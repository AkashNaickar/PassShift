import { createHash } from "node:crypto";
import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import { GetParameterCommand } from "@aws-sdk/client-ssm";
import { PollyClient, SynthesizeSpeechCommand } from "@aws-sdk/client-polly";
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  CORRIDOR_ORDER, CopilotRequestSchema, STATUS_SEVERITY, VEHICLE_PROFILES, buildDeterministicCopilotResponse,
  copilotTemplateReply, corridorCheckpoint, evaluateCheckpointRisk, findHourPoint, formatIstClock,
  getScenario, hourIso, parseScenarioId, verifyCopilotOutput, windows,
  type CheckpointStatus, type CopilotForecastContext, type CopilotGroundTruth, type CopilotLanguage,
  type CopilotResponse, type CorridorCheckpointId, type HourlyCorridorForecast
} from "@passshift/shared";
import { s3 } from "./s3";
import { emitMetric, env, log } from "./logger";
import { enforceCooldown } from "./cooldown";
import { killSwitchEnabled } from "./killSwitches";
import { consumeCopilotBudget, recordCopilotTokens } from "./budget";
import { ssm } from "./systemHealth";

const bedrock = new BedrockRuntimeClient({});
const polly = new PollyClient({});

export class CopilotForecastConflictError extends Error {
  override name = "CopilotForecastConflictError";
  constructor(message = "Forecast changed. Refresh before asking Copilot.") {
    super(message);
  }
}

/** Reads Bedrock Converse usage without double counting totalTokens vs input+output. */
export function copilotResponseTokens(usage: {
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
  totalTokens?: number | undefined;
} | undefined): number {
  if (!usage) return 0;
  const total = typeof usage.totalTokens === "number" && Number.isFinite(usage.totalTokens)
    ? usage.totalTokens : 0;
  if (total > 0) return Math.round(total);
  const input = typeof usage.inputTokens === "number" && Number.isFinite(usage.inputTokens)
    ? usage.inputTokens : 0;
  const output = typeof usage.outputTokens === "number" && Number.isFinite(usage.outputTokens)
    ? usage.outputTokens : 0;
  return Math.max(0, Math.round(input + output));
}

const SYSTEM_PROMPT = [
  "You are PassShift Dispatch. Directly answer the user's specific question in two or three concise, natural spoken sentences, using ONLY facts, numbers, places, times, windows, vehicle limits and verdicts present in the groundTruth JSON and the user's question.",
  "Never invent, round differently, or alter any number, checkpoint name, timestamp, window or verdict; when explaining a GO, CAUTION, HOLD, NO-GO or CLOSED status, always cite the relevant exact cm snow, °C temperature and km/h wind gust from groundTruth and the specific threshold or risk reason that applies to the asked vehicle.",
  "Understand English, Hindi, Hinglish and casual Indian regional queries such as Tanglish 'yeppo polam' ('when can we go?'); interpret the question's intent, then reply naturally in the requested UI language: English for en-IN, or natural Hindi in Devanagari for hi-IN.",
  "If the user asks when to go, or if the current window or checkpoint status is HOLD or NO-GO, explicitly name the best safer crossing window from groundTruth.crossingWindows with its exact time and status. If bestRecommendedWindow is 'none today', state clearly that no window is safe today, do not recommend travel now, and suggest waiting for the next forecast run or checking whether upgrading to 4x4 + chains changes the verdict when groundTruth.vehicleUpgrade says it does.",
  "Use groundTruth.statusLabel and each crossing window's statusLabel when naming statuses. If the asked status is HOLD or NO-GO, state clearly that it is not safe, never say the route is safe, you can drive/travel, go ahead, or all clear, and never recommend travel in the asked window. If the asked status is GO or CAUTION, state only its status and metrics and do not use no-go, unsafe, not safe, avoid driving, or closed wording anywhere. For GO or CAUTION, do not claim the road is officially open or closed.",
  "Use groundTruth.checkpoint, groundTruth.metrics, groundTruth.vehicleLimits, groundTruth.crossingWindows, groundTruth.bestRecommendedWindow and groundTruth.vehicleUpgrade whenever relevant so different questions get specific, distinct answers; never repeat the same generic boilerplate sentence for different questions. Return only the sentences."
].join(" ");

interface VoiceConfig { VoiceId: string; Engine: string; LanguageCode: "en-IN" | "hi-IN" }

export function copilotVoice(language: CopilotLanguage): VoiceConfig {
  const overrideVoice = process.env.POLLY_VOICE_ID;
  const overrideEngine = process.env.POLLY_ENGINE;
  const LanguageCode = language === "hi" ? "hi-IN" : "en-IN";
  if (overrideVoice) {
    return {
      VoiceId: overrideVoice,
      Engine: overrideEngine ?? (overrideVoice === "Kiara" || overrideVoice === "Arjun" ? "generative" : "neural"),
      LanguageCode
    };
  }
  return { VoiceId: "Kajal", Engine: "neural", LanguageCode };
}

export interface CopilotAudio {
  audioUrl: string; s3Key: string; cacheHit: boolean; voiceId: string; engine: string;
}

export async function synthesizeCopilotSpeech(text: string, language: CopilotLanguage,
  caller?: { sourceIp?: string }): Promise<CopilotAudio | null> {
  if (process.env.ENABLE_COPILOT_AUDIO !== "true" || process.env.ENABLE_POLLY === "false") return null;
  if (!(await killSwitchEnabled("ENABLE_POLLY"))) return null;
  try {
    const Bucket = env("BUCKET_NAME");
    const voice = copilotVoice(language);
    const fingerprint = createHash("sha256")
      .update(voice.VoiceId + "|" + voice.Engine + "|" + voice.LanguageCode + "|" + text).digest("hex");
    const s3Key = `audio/copilot/${language}/${fingerprint}.mp3`;
    const listed = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: s3Key, MaxKeys: 1 }));
    let cacheHit = listed.Contents?.[0]?.Key === s3Key;
    emitMetric("CopilotAudioCacheHitRatio", cacheHit ? 1 : 0, "None", { language });
    if (!cacheHit) {
      if (caller) await enforceCooldown("POLLY", caller.sourceIp);
      const speech = await polly.send(new SynthesizeSpeechCommand({
        VoiceId: voice.VoiceId as never, Engine: voice.Engine as never, LanguageCode: voice.LanguageCode as never,
        OutputFormat: "mp3", Text: text, TextType: "text"
      }));
      const bytes = await speech.AudioStream?.transformToByteArray();
      if (!bytes?.length) throw new Error("Empty Polly response");
      try {
        await s3.send(new PutObjectCommand({ Bucket, Key: s3Key, Body: bytes, ContentType: "audio/mpeg", IfNoneMatch: "*" }));
      } catch (error) {
        if (!(error instanceof Error && error.name === "PreconditionFailed")) throw error;
        cacheHit = true;
      }
    }
    const audioUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket, Key: s3Key }), { expiresIn: 300 });
    return { audioUrl, s3Key, cacheHit, voiceId: voice.VoiceId, engine: voice.Engine };
  } catch (error) {
    log("COPILOT_AUDIO_FALLBACK", {
      correlationId: "copilot", mode: null, runTimeUtc: null,
      invariantResult: error instanceof Error ? error.name : "ERROR", durationMs: 0
    }, { language });
    return null;
  }
}

export type BedrockPhraser = (groundTruth: CopilotGroundTruth, language: CopilotLanguage, question: string) => Promise<string | null>;

export const phraseCopilotWithBedrock: BedrockPhraser = async (groundTruth, language, question) => {
  if (!(await killSwitchEnabled("ENABLE_BEDROCK"))) return null;
  const modelId = process.env.BEDROCK_MODEL_ID;
  if (!modelId) return null;
  try {
    const guardrailIdentifier = process.env.BEDROCK_GUARDRAIL_ID || undefined;
    const guardrailVersion = process.env.BEDROCK_GUARDRAIL_VERSION || undefined;
    const guardrailConfig = guardrailIdentifier
      ? { guardrailIdentifier, guardrailVersion: guardrailVersion ?? "DRAFT" } : undefined;
    const response = await bedrock.send(new ConverseCommand({
      modelId,
      system: [{ text: SYSTEM_PROMPT }],
      messages: [{
        role: "user",
        content: [{ text: JSON.stringify({ language: language === "hi" ? "hi-IN" : "en-IN", question, groundTruth }) }]
      }],
      inferenceConfig: { maxTokens: 260, temperature: 0 },
      ...(guardrailConfig ? { guardrailConfig } : {})
    }));
    const parts = response.output?.message?.content ?? [];
    const text = parts.map(part => "text" in part && typeof part.text === "string" ? part.text : "")
      .join(" ").replace(/\s+/g, " ").trim();
    const tokens = copilotResponseTokens(response.usage);
    if (tokens > 0) await recordCopilotTokens(tokens);
    return text || null;
  } catch (error) {
    emitMetric("CopilotBedrockFallback", 1, "Count", { reason: error instanceof Error ? error.name : "ERROR" });
    return null;
  }
};

const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_API_KEY_PARAMETER = "/passshift/prod/GROQ_API_KEY";
let groqApiKeyCache: { value: string | null; expiresAt: number } = { value: null, expiresAt: 0 };

async function getGroqApiKey(): Promise<string | null> {
  const now = Date.now();
  if (groqApiKeyCache.expiresAt > now) return groqApiKeyCache.value;
  try {
    const result = await ssm.send(new GetParameterCommand({
      Name: GROQ_API_KEY_PARAMETER,
      WithDecryption: true
    }));
    const value = result.Parameter?.Value?.trim() || null;
    groqApiKeyCache = { value, expiresAt: now + 60_000 };
    return value;
  } catch {
    groqApiKeyCache = { value: null, expiresAt: now + 60_000 };
    return null;
  }
}

export const phraseCopilotWithGroq: BedrockPhraser = async (groundTruth, language, question) => {
  if (process.env.ENABLE_GROQ !== "true") return null;
  const apiKey = await getGroqApiKey();
  if (!apiKey) return null;
  try {
    const response = await fetch(GROQ_CHAT_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL_ID || "openai/gpt-oss-20b",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: JSON.stringify({ language, question, groundTruth }) }
        ],
        reasoning_effort: "low",
        include_reasoning: false,
        temperature: 0.2,
        max_completion_tokens: 600,
        stream: false
      }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return null;
    const data = await response.json() as {
      choices?: { message?: { content?: unknown } }[];
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
    };
    const rawContent = data.choices?.[0]?.message?.content;
    const content = typeof rawContent === "string" ? rawContent.trim() : "";
    if (!content) return null;
    const promptRaw = data.usage?.prompt_tokens;
    const completionRaw = data.usage?.completion_tokens;
    const promptTokens = typeof promptRaw === "number" && Number.isFinite(promptRaw) ? promptRaw : 0;
    const completionTokens = typeof completionRaw === "number" && Number.isFinite(completionRaw) ? completionRaw : 0;
    const tokens = Math.max(0, Math.round(promptTokens + completionTokens));
    if (tokens > 0) await recordCopilotTokens(tokens);
    return content;
  } catch {
    return null;
  }
};

function copilotStatusLabel(status: CheckpointStatus): string {
  if (status === "NO_GO") return "HOLD";
  if (status === "CLOSED_LIKELY") return "NO-GO";
  return status;
}

export function buildCopilotPhrasingGroundTruth(forecast: HourlyCorridorForecast, base: CopilotGroundTruth, humanEquivalent: string) {
  const available = CORRIDOR_ORDER.filter(id => forecast.hours.some(point => point.checkpointId === id));
  const checkpointInfo = corridorCheckpoint(base.checkpointId);
  const profile = VEHICLE_PROFILES[base.vehicleProfile];
  const checkpointAvailable = available.includes(base.checkpointId) && !base.checkpointUnavailable;
  const point = checkpointAvailable ? findHourPoint(forecast, base.checkpointId, base.hourOffset) : null;
  const risk = point ? evaluateCheckpointRisk(point, base.vehicleProfile) : null;

  const crossingWindows = windows.map((window, slot) => {
    const startHourOffset = slot * 3;
    const startIso = hourIso(forecast.baseTimeIso, startHourOffset);
    const endIso = hourIso(forecast.baseTimeIso, startHourOffset + 3);
    let worst: CheckpointStatus = "GO";
    let worstCheckpoint: CorridorCheckpointId | null = null;
    for (let hourOffset = startHourOffset; hourOffset < startHourOffset + 3; hourOffset++) {
      for (const checkpointId of available) {
        const hourPoint = findHourPoint(forecast, checkpointId, hourOffset);
        const hourRisk = evaluateCheckpointRisk(hourPoint, base.vehicleProfile);
        if (STATUS_SEVERITY[hourRisk.status] > STATUS_SEVERITY[worst]) {
          worst = hourRisk.status;
          worstCheckpoint = checkpointId;
        }
      }
    }
    return {
      windowId: window.id,
      name: window.name,
      time: `${formatIstClock(startIso)}–${formatIstClock(endIso)}`,
      status: worst,
      statusLabel: copilotStatusLabel(worst),
      worstCheckpoint: worstCheckpoint ? corridorCheckpoint(worstCheckpoint).shortName : null
    };
  });
  const bestWindowToday = crossingWindows.find(window => window.status === "GO")
    ?? crossingWindows.find(window => window.status === "CAUTION")
    ?? null;
  const bestRecommendedWindow = bestWindowToday
    ? `${bestWindowToday.time} (${bestWindowToday.statusLabel})`
    : "none today";

  const upgradeProfile = VEHICLE_PROFILES["AWD_4X4_CHAINS"];
  const vehicleUpgrade = point ? (() => {
    const upgradeRisk = evaluateCheckpointRisk(point, "AWD_4X4_CHAINS");
    return {
      fromVehicleProfile: base.vehicleProfile,
      fromVehicleLabel: base.vehicleLabel,
      fromStatus: base.status,
      fromStatusLabel: copilotStatusLabel(base.status),
      toVehicleProfile: "AWD_4X4_CHAINS" as const,
      toVehicleLabel: upgradeProfile.label,
      status: upgradeRisk.status,
      statusLabel: copilotStatusLabel(upgradeRisk.status),
      changesVerdict: upgradeRisk.status !== base.status,
      alreadyEquipped: base.vehicleProfile === "AWD_4X4_CHAINS",
      reason: upgradeRisk.humanEquivalent,
      thresholds: {
        maxSnowCm: upgradeProfile.maxSnowCm,
        maxWindKmh: upgradeProfile.maxWindKmh,
        blackIceSafe: upgradeProfile.blackIceSafe
      }
    };
  })() : null;

  const slot = Math.max(0, Math.min(windows.length - 1, Math.floor(base.hourOffset / 3)));
  const windowPoints = point && checkpointAvailable
    ? [slot * 3, slot * 3 + 1, slot * 3 + 2].map(hourOffset => findHourPoint(forecast, base.checkpointId, hourOffset))
    : [];
  const windowPeakWindGustKmh = windowPoints.length
    ? Math.max(...windowPoints.map(item => item.windKmh))
    : base.windKmh;
  const windowPeakSnowfallCmPerHr = windowPoints.length
    ? Math.max(...windowPoints.map(item => item.snowCmPerHr))
    : base.snowCmPerHr;

  const metrics = point && risk ? {
    snowfallCmPerHr: base.snowCmPerHr,
    recentSnow24hCm: base.recentSnow24hCm,
    effectiveSnowCm: risk.effectiveSnowCm,
    temperatureC: base.tempC,
    windGustKmh: base.windKmh,
    windowPeakWindGustKmh,
    windowPeakSnowfallCmPerHr,
    visibilityM: base.visibilityAvailable === false ? null : base.visibilityM,
    visibilityNote: base.visibilityAvailable === false ? "not reported in live snapshot" : "reported",
    blackIceRisk: base.blackIceRisk,
    providerSpread: base.providerSpread,
    status: base.status,
    statusLabel: copilotStatusLabel(base.status),
    reason: base.humanEquivalent,
    thresholdReasons: risk.reasons
  } : {
    status: base.status,
    statusLabel: copilotStatusLabel(base.status),
    reason: base.humanEquivalent,
    note: "The asked checkpoint is not reported in this forecast snapshot; do not invent its weather numbers."
  };

  return {
    ...base,
    humanEquivalent,
    statusLabel: copilotStatusLabel(base.status),
    checkpoint: {
      id: base.checkpointId,
      name: checkpointInfo.name,
      shortName: checkpointInfo.shortName,
      elevationM: checkpointInfo.elevationM,
      km: checkpointInfo.km,
      timeIst: base.timeIst,
      status: base.status,
      statusLabel: copilotStatusLabel(base.status),
      available: checkpointAvailable
    },
    metrics,
    vehicleLimits: {
      vehicleProfile: base.vehicleProfile,
      vehicleLabel: base.vehicleLabel,
      profileLabel: profile.label,
      maxSnowCm: profile.maxSnowCm,
      maxWindKmh: profile.maxWindKmh,
      blackIceSafe: profile.blackIceSafe,
      clearanceLabel: profile.clearanceLabel,
      effectiveSnowCm: risk?.effectiveSnowCm ?? null
    },
    crossingWindows,
    bestRecommendedWindow,
    vehicleUpgrade
  };
}

export type CopilotOutcome =
  | { ok: true; response: CopilotResponse }
  | { ok: false; code: number; error: string };

function hindiClearancePhrase(truth: CopilotGroundTruth): string {
  const profile = VEHICLE_PROFILES[truth.vehicleProfile];
  const rate = Math.max(0, truth.snowCmPerHr);
  const recent = Math.max(0, truth.recentSnow24hCm);
  const effectiveSnow = Number(Math.max(recent, rate * 3).toFixed(2));
  const temp = truth.tempC.toFixed(1).replace("-", "−");
  const wind = Math.max(0, truth.windKmh);
  const visibility = Math.max(0, truth.visibilityM);
  if (truth.status === "CLOSED_LIKELY") {
    if (visibility < 120) {
      return `${Math.round(visibility)} मीटर दृश्यता = व्हाइटआउट; ${profile.label} के लिए पोर्टल बंद होने की संभावना है।`;
    }
    return `${effectiveSnow.toFixed(0)} सेमी ताज़ी बर्फ = पोर्टल बंद होने की संभावना; ${profile.label} आगे नहीं बढ़ सकता।`;
  }
  if (effectiveSnow > profile.maxSnowCm && truth.blackIceRisk === "HIGH") {
    return `${effectiveSnow.toFixed(1)} सेमी ताज़ी बर्फ और ${temp}°C = हैचबैक के लिए व्हील-हब गहरी बर्फ और ब्लैक आइस; ${profile.label} की सीमा ${profile.maxSnowCm} सेमी है।`;
  }
  if (truth.blackIceRisk === "HIGH") {
    const depth = effectiveSnow > 0 ? `${effectiveSnow.toFixed(1)} सेमी बर्फ` : "0 सेमी सक्रिय बर्फ";
    const safety = profile.blackIceSafe ? "केवल चेन और 4×4" : `${profile.label} के लिए असुरक्षित`;
    return `${depth}, ${temp}°C पर रिफ्रीज़/नमी के साथ = आईने जैसी फिसलन वाली ब्लैक आइस; ${safety}।`;
  }
  if (effectiveSnow > profile.maxSnowCm) {
    const depth = effectiveSnow >= 10 ? "हैचबैक के लिए व्हील-हब गहरी" : "बंपर तक गहरी";
    return `${effectiveSnow.toFixed(1)} सेमी ताज़ी बर्फ = ${depth}; ${profile.label} की सीमा ${profile.maxSnowCm} सेमी है।`;
  }
  if (wind >= profile.maxWindKmh * 0.75) {
    return `${wind.toFixed(0)} किमी/घंटा झोंके = ${profile.label} के लिए क्रॉसविंड और उड़ती बर्फ का जोखिम (सीमा ${profile.maxWindKmh} किमी/घंटा)।`;
  }
  if (effectiveSnow > 0 || rate > 0) {
    const accumulation = rate >= 1.5 ? "तेज़ जमाव" : "हल्की परत";
    return `${Math.max(effectiveSnow, rate * 3).toFixed(1)} सेमी ताज़ी बर्फ ${temp}°C पर = ${profile.label} के लिए ${accumulation}।`;
  }
  if (truth.providerSpread === "WHIPSAW") {
    return `इस घंटे प्रदाताओं के अनुमान उलट-फेर दिखा रहे हैं; ${profile.label} को सत्यापित अपडेट की प्रतीक्षा करनी चाहिए।`;
  }
  return `0 सेमी सक्रिय बर्फ, ${temp}°C — ${profile.label} के लिए सूखा कॉरिडोर।`;
}

function localizeHindiReply(reply: string, truth: CopilotGroundTruth): string {
  if (truth.language !== "hi") return reply;
  const localized = truth.humanEquivalent
    ? reply.split(truth.humanEquivalent).join(hindiClearancePhrase(truth))
    : reply;
  return localized.replace(/\bNO[ _]GO\b/g, "NO-GO");
}

export async function processCopilotRequest(raw: unknown, options: {
  synthesize?: boolean;
  caller?: { sourceIp?: string };
  bedrockPhraser?: BedrockPhraser;
  loadForecast?: (context: CopilotForecastContext) => Promise<HourlyCorridorForecast | null>;
} = {}): Promise<CopilotOutcome> {
  const started = Date.now();
  const parsed = CopilotRequestSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, code: 400, error: "Invalid copilot request. Provide a query and valid options." };
  const request = parsed.data;

  let forecast: HourlyCorridorForecast;
  if (request.context) {
    if (!options.loadForecast) {
      return { ok: false, code: 400, error: "Copilot forecast context is not supported by this endpoint." };
    }
    try {
      const loaded = await options.loadForecast(request.context);
      if (!loaded) {
        return { ok: false, code: 404, error: "No verified forecast is available for this Copilot question." };
      }
      forecast = loaded;
    } catch (error) {
      if (error instanceof CopilotForecastConflictError) {
        return { ok: false, code: 409, error: error.message };
      }
      log("COPILOT_CONTEXT_UNAVAILABLE", {
        correlationId: "copilot", mode: request.context.mode, runTimeUtc: request.context.runTimeUtc ?? null,
        invariantResult: error instanceof Error ? error.name : "ERROR", durationMs: Date.now() - started
      }, { date: request.context.date, slot: request.context.slot });
      return { ok: false, code: 503, error: "Could not load the verified forecast for this Copilot question." };
    }
  } else {
    forecast = getScenario(parseScenarioId(request.scenarioId));
  }

  const budget = await consumeCopilotBudget();
  const base = buildDeterministicCopilotResponse(forecast, request, "DETERMINISTIC_FALLBACK");
  const phraseTruth = buildCopilotPhrasingGroundTruth(
    forecast,
    base.groundTruth,
    base.groundTruth.language === "hi" ? hindiClearancePhrase(base.groundTruth) : base.groundTruth.humanEquivalent
  );
  let reply = localizeHindiReply(base.reply, base.groundTruth);
  let source = base.source;

  if (budget.allowed) {
    let llmText: string | null;
    if (options.bedrockPhraser) {
      llmText = await options.bedrockPhraser(phraseTruth, base.language, request.query);
    } else {
      llmText = await phraseCopilotWithBedrock(phraseTruth, base.language, request.query);
      if (!llmText && process.env.ENABLE_GROQ === "true") {
        llmText = await phraseCopilotWithGroq(phraseTruth, base.language, request.query);
      }
    }
    if (llmText) {
      const candidate = localizeHindiReply(llmText, base.groundTruth);
      const check = verifyCopilotOutput(candidate, phraseTruth);
      if (check.verified) {
        reply = candidate;
        source = "BEDROCK_VERIFIED";
        emitMetric("CopilotBedrockVerified", 1, "Count", { language: base.language });
      } else {
        emitMetric("CopilotVerificationFallback", 1, "Count", { reason: "verifier_rejected" });
      }
    }
  }
  if (!verifyCopilotOutput(reply, phraseTruth).verified) {
    reply = localizeHindiReply(copilotTemplateReply(base.groundTruth), base.groundTruth);
    source = "DETERMINISTIC_FALLBACK";
  }
  const finalVerification = verifyCopilotOutput(reply, phraseTruth);
  if (!finalVerification.verified) {
    return { ok: false, code: 500, error: "Copilot output failed deterministic verification." };
  }
  const audio = options.synthesize === false || !budget.allowed
    ? null
    : await synthesizeCopilotSpeech(reply, base.language, options.caller);
  const groundTruth = base.groundTruth.language === "hi"
    ? { ...base.groundTruth, humanEquivalent: hindiClearancePhrase(base.groundTruth) }
    : base.groundTruth;
  const response: CopilotResponse = {
    ...base, groundTruth, reply, source, verified: true, verification: finalVerification,
    audioUrl: audio?.audioUrl ?? null, audioS3Key: audio?.s3Key ?? null,
    audioCacheHit: audio?.cacheHit ?? null, audioVoice: audio ? `${audio.voiceId}/${audio.engine}` : null
  };
  log("COPILOT_REQUEST", {
    correlationId: "copilot", mode: request.context?.mode ?? null,
    runTimeUtc: request.context?.runTimeUtc ?? null,
    invariantResult: response.verified ? "VERIFIED" : "REJECTED", durationMs: Date.now() - started
  }, {
    intent: response.intent, source: response.source, language: response.language,
    scenarioId: forecast.id, budgetAllowed: budget.allowed, budgetReason: budget.reason
  });
  return { ok: true, response };
}
