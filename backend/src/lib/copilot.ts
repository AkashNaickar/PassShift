import { createHash } from "node:crypto";
import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import { GetParameterCommand } from "@aws-sdk/client-ssm";
import { PollyClient, SynthesizeSpeechCommand } from "@aws-sdk/client-polly";
import { GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  CORRIDOR_ORDER, CopilotRequestSchema, STATUS_SEVERITY, VEHICLE_PROFILES, allowedNumbersFromGroundTruth,
  buildDeterministicCopilotResponse, copilotTemplateReply, corridorCheckpoint, evaluateCheckpointRisk,
  findHourPoint, formatIstClock, getScenario, hourIso, parseScenarioId, windows,
  type CheckpointStatus, type CopilotForecastContext, type CopilotGroundTruth, type CopilotLanguage,
  type CopilotResponse, type CopilotVerification, type CorridorCheckpointId, type HourlyCorridorForecast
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
  "You are PassShift Dispatch. Treat groundTruth as live reference data, not a template to recite verbatim: answer only what the user actually asked, naturally and concisely in one to three spoken sentences, in the requested UI language (en or hi): English for en and natural Hindi in Devanagari for hi, understanding English, Hindi, Hinglish and Indian regional phrasing seamlessly.",
  "If the user simply greets you, asks what you do, or makes brief small talk, reply briefly and naturally as PassShift Dispatch without dumping weather metrics or verdicts they did not ask for.",
  "If the user asks about safety, timing, vehicles, or specific metrics such as snow, temperature or wind, answer their exact question using ONLY relevant facts from groundTruth and the user's question; never invent, round differently, alter or contradict any number, checkpoint, time, crossing window, vehicle limit or verdict. Name the current status only with groundTruth.statusLabel and each window status only with that window's statusLabel, never raw status codes.",
  "For safety or driving questions, clearly state the applicable statusLabel and cite the key relevant exact metrics from groundTruth (the cm snow, °C temperature or km/h wind gust that drive the verdict) plus the threshold or risk reason for the asked vehicle. If the user asks when to go, use groundTruth.crossingWindows and groundTruth.bestRecommendedWindow; if bestRecommendedWindow is 'none today', say no window is safe today, do not recommend travel now, and only mention a vehicle upgrade if groundTruth.vehicleUpgrade says it changes the verdict.",
  "If the asked status is HOLD or NO-GO, state clearly that it is not safe, never claim the crossing is GO, safe, clear to cross or fine to travel, and never recommend travel in the asked window. If the asked status is CAUTION, state caution and never claim unrestricted GO or that it is completely safe. If the asked status is GO, do not use NO-GO, unsafe, not safe, avoid driving or closed wording. For GO or CAUTION, do not claim the road is officially open or closed.",
  "Plain text only: never use Markdown such as **bold**, *italics*, backticks, bullets or headers. Return only the reply sentences."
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
        temperature: 0.25,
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

// Safety-invariant verifier for Dispatch replies. groundTruth is live reference data,
// not a checklist to recite: conversational/partial answers pass while verdict
// contradictions, invented weather measurements and unsupported clock times fail.
const DISPATCH_DEVANAGARI_DIGITS = "०१२३४५६७८९";

function normalizeDispatchDigits(text: string) {
  return text.replace(/[०-९]/g, digit => String(DISPATCH_DEVANAGARI_DIGITS.indexOf(digit)));
}

function dispatchMeasurementRegex() {
  return /(?<![\dA-Za-z])([-−]?\d[\d,]*(?:\.\d+)?)\s*(?:cm|°\s*c|℃|km\s*\/\s*h(?:r|our)?|kmh|kph|किमी\s*\/\s*घंटा|सेमी)(?![A-Za-z])/gi;
}

function dispatchMeasurementValues(text: string): number[] {
  const values: number[] = [];
  for (const match of normalizeDispatchDigits(text).matchAll(dispatchMeasurementRegex())) {
    const raw = match[1]?.replace(/[−,]/g, character => character === "," ? "" : "-");
    if (!raw) continue;
    const value = Number(raw);
    if (Number.isFinite(value)) values.push(value);
  }
  return values;
}

function dispatchClockRegex() {
  return /(?<!\d)(\d{1,2}):(\d{2})(?:\s*(a\.?m\.?|p\.?m\.?))?(?!\d)/gi;
}

function normalizeDispatchClock(hourText: string, minuteText: string, meridiem?: string): string | null {
  let hour = Number(hourText);
  const minute = Number(minuteText);
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute < 0 || minute > 59) return null;
  const suffix = meridiem?.toLowerCase().replace(/\./g, "");
  if (suffix === "am" || suffix === "pm") {
    if (hour < 1 || hour > 12) return null;
    if (suffix === "am" && hour === 12) hour = 0;
    if (suffix === "pm" && hour < 12) hour += 12;
  } else if (hour < 0 || hour > 23) {
    return null;
  }
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function dispatchClockTimes(text: string): string[] {
  const times: string[] = [];
  for (const match of normalizeDispatchDigits(text).matchAll(dispatchClockRegex())) {
    const normalized = normalizeDispatchClock(match[1] ?? "", match[2] ?? "", match[3]);
    if (normalized) times.push(normalized);
  }
  return times;
}

function allowedDispatchClockTimes(groundTruth: unknown): Set<string> {
  const allowed = new Set<string>();
  function visit(value: unknown, depth = 0) {
    if (depth > 8 || value === null || value === undefined) return;
    if (typeof value === "string") {
      const withoutIso = value.replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?\b/g, " ");
      for (const time of dispatchClockTimes(withoutIso)) allowed.add(time);
      return;
    }
    if (Array.isArray(value)) { value.forEach(item => visit(item, depth + 1)); return; }
    if (typeof value === "object") Object.values(value as Record<string, unknown>).forEach(item => visit(item, depth + 1));
  }
  visit(groundTruth);
  return allowed;
}

const dispatchImpededPositivePatterns: RegExp[] = [
  /\b(?:is|are|it's|it is)\s+safe\s+to\s+(?:drive|travel|cross|go|proceed|pass)\b/i,
  /\bsafe\s+to\s+(?:drive|travel|cross|go|proceed|pass)\b/i,
  /\b(?:is|are|it's|it is|looks?|seems?|remains?|stays?)\s+(?:now\s+|currently\s+|an?\s+)?safe\b/i,
  /\bsafe\s+(?:for|with)\s+(?:a\s+)?(?:all\s+)?(?:2wd|4x4|hatchback|suv|taxi|vehicle|driving|travel)\b/i,
  /\b(?:you|we|one)\s+can\s+(?:drive|travel|cross|go|proceed|pass)\b/i,
  /\b(?:good|fine|okay|ok|safe)\s+to\s+(?:drive|travel|cross|go|proceed)\b/i,
  /\bgo\s+ahead\b/i,
  /\ball\s+clear\b/i,
  /\bclear\s+to\s+(?:cross|drive|travel|go|proceed|pass)\b/i,
  /\b(?:crossing|route|road|corridor|pass|portal|it)\s+(?:is|are|looks?|seems?|remains?|stays?|now|currently)\s+(?:all\s+)?clear\b/i,
  /\b(?:road|route|portal|crossing|pass)\s+(?:is|are|looks?|seems?|remains?|stays?|now|currently)\s+open\b/i,
  /\bopen\s+to\s+(?:travel|traffic|traffic\s+flow|crossing)\b/i,
  /\bno\s+(?:risk|problem|danger|hazard)\b/i,
  /\b(?:status|verdict|crossing|route|road|portal|checkpoint|it(?:'s|\s+is)|that(?:'s|\s+is)|this\s+is)\s*(?::|=|-)?\s*(?:is\s+|now\s+|currently\s+|an?\s+)*(?:unrestricted\s+)?GO(?![A-Za-z_-])/i,
  /\b(?:is|are|looks?|seems?|remains?|stays?)\s+(?:now\s+|currently\s+|an?\s+)*(?:unrestricted\s+)?GO(?![A-Za-z_-])/i,
  /^\s*(?:yes[,.!]?\s*)?(?:an?\s+)?(?:unrestricted\s+)?GO(?![A-Za-z_-])/,
  /\bja\s+sakta\s+(?:hai|ho)\b/i,
  /\bja\s+sakte\s+(?:hain|ho)\b/i,
  /\bsafe\s+hai\b/i,
  /कोई\s+खतरा\s+नहीं/i,
  /जा\s+सकते\s+हैं/i,
  /जा\s+सकता\s+है/i,
  /सुरक्षित\s+है(?:ं)?/i
];

const dispatchCautionPatterns: RegExp[] = [
  /\bcaution\b/i, /\bcareful(?:ly)?\b/i, /\bwith\s+care\b/i, /\bwarning\b/i,
  /\bwatch\s+out\b/i, /\bdrive\s+slowly\b/i, /सावधान/i, /सतर्क/i, /चेतावनी/i
];

const dispatchGoNegativePatterns: RegExp[] = [
  /\bnot\s+safe\b/i, /\bunsafe\b/i, /\bdo\s+not\s+(?:drive|travel|cross)\b/i,
  /\bdon't\s+(?:drive|travel|cross)\b/i, /\bavoid\s+(?:driving|travel|travelling|traveling|crossing)\b/i,
  /\bno[- ]?go\b/i, /\bdo\s+not\s+enter\b/i, /\bclosed\s+likely\b/i,
  /सुरक्षित\s+नहीं/i, /मत\s+जाएं/i, /खतरनाक/i
];

const dispatchNegationBefore = /(?:not|never|cannot|can't|can\s+not|don't|do\s+not|isn't|aren't|won't|unsafe|नहीं|मत|no)\s*$/i;
const dispatchHypotheticalBefore = /(?:\bif|\bwhether)\s+(?:[A-Za-z']+\s+){0,3}$/i;

function hasDispatchUnnegated(text: string, patterns: RegExp[]) {
  for (const pattern of patterns) {
    const flags = pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g";
    const regex = new RegExp(pattern.source, flags);
    for (let match = regex.exec(text); match !== null; match = regex.exec(text)) {
      const before = text.slice(Math.max(0, match.index - 32), match.index);
      if (!dispatchNegationBefore.test(before) && !dispatchHypotheticalBefore.test(before)) return true;
      if (regex.lastIndex === match.index) regex.lastIndex++;
    }
  }
  return false;
}

function hasDispatchSafetyClaim(text: string, patterns: RegExp[]) {
  const sentences = text.split(/(?<=[.!?])\s+|\n+/);
  for (const sentence of sentences) {
    const trimmed = sentence.trim();
    if (!trimmed || /\?$/.test(trimmed)) continue;
    const unwrapped = trimmed.replace(/^["'“‘]+/, "").trim();
    if (/^(?:is|are|am|can|could|should|would|will|shall|may|might|what|when|where|how|which|who|why|kya|क्या)\b/i.test(unwrapped)) continue;
    if (hasDispatchUnnegated(trimmed, patterns)) return true;
  }
  return false;
}

function dispatchStatusKind(groundTruth: unknown): "IMPEDED" | "CAUTION" | "GO" | "UNKNOWN" {
  if (!groundTruth || typeof groundTruth !== "object") return "UNKNOWN";
  const record = groundTruth as Record<string, unknown>;
  const values = [record.status, record.statusLabel]
    .filter((value): value is string => typeof value === "string")
    .map(value => value.trim().toUpperCase().replace(/[\s-]+/g, "_"));
  if (values.some(value => value === "NO_GO" || value === "CLOSED_LIKELY" || value === "HOLD")) return "IMPEDED";
  if (values.includes("CAUTION")) return "CAUTION";
  if (values.includes("GO")) return "GO";
  return "UNKNOWN";
}

export function verifyCopilotOutput(llmText: string, groundTruth: unknown): CopilotVerification {
  const reasons: string[] = [];
  const allowed = allowedNumbersFromGroundTruth(groundTruth);
  const text = typeof llmText === "string" ? llmText.trim() : "";
  if (!text) reasons.push("empty response");

  const disallowed = new Set<number>();
  for (const value of dispatchMeasurementValues(text)) {
    if (!Number.isFinite(value) || !allowed.has(value)) disallowed.add(value);
  }
  if (disallowed.size) reasons.push("measurements not present in ground truth: " + [...disallowed].join(", "));

  const allowedTimes = allowedDispatchClockTimes(groundTruth);
  const inventedTimes = [...new Set(dispatchClockTimes(text).filter(time => !allowedTimes.has(time)))];
  if (inventedTimes.length) reasons.push("crossing window times not present in ground truth: " + inventedTimes.join(", "));

  const statusKind = dispatchStatusKind(groundTruth);
  const rawStatus = groundTruth && typeof groundTruth === "object"
    ? (groundTruth as { status?: unknown }).status : undefined;
  const statusName = typeof rawStatus === "string" && rawStatus ? rawStatus : statusKind.toLowerCase();
  const positiveClaim = hasDispatchSafetyClaim(text, dispatchImpededPositivePatterns);
  let polarityViolation = false;
  if (statusKind === "IMPEDED") {
    if (positiveClaim) {
      polarityViolation = true;
      reasons.push("positive safety phrasing contradicts " + statusName);
    }
  } else if (statusKind === "CAUTION") {
    if (positiveClaim && !hasDispatchUnnegated(text, dispatchCautionPatterns)) {
      polarityViolation = true;
      reasons.push("unrestricted safety phrasing contradicts CAUTION without caution");
    }
    if (hasDispatchSafetyClaim(text, dispatchGoNegativePatterns)) {
      polarityViolation = true;
      reasons.push("negative safety phrasing contradicts CAUTION");
    }
  } else if (statusKind === "GO") {
    if (hasDispatchSafetyClaim(text, dispatchGoNegativePatterns)) {
      polarityViolation = true;
      reasons.push("negative safety phrasing contradicts " + statusName);
    }
  }

  return {
    verified: reasons.length === 0, reasons,
    disallowedNumbers: [...disallowed], polarityViolation,
    allowedNumbers: [...allowed].sort((a, b) => a - b)
  };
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
      const candidate = localizeHindiReply(llmText.replace(/\*\*|__|`/g, ""), base.groundTruth);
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
