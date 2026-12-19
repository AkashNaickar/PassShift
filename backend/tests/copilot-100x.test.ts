import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import {
  CopilotRequestSchema, buildCopilotGroundTruth, buildDeterministicCopilotResponse,
  copilotForecastFromHead, copilotTemplateReply, getScenario, parseCopilotIntent,
  resolveCopilotDeterministic, verifyCopilotOutput
} from "@passshift/shared";
import { processCopilotRequest, CopilotForecastConflictError } from "../src/lib/copilot";
import { handler, route } from "../src/handlers/api";
import { s3 } from "../src/lib/s3";
import { db } from "../src/lib/dynamo";

beforeEach(() => {
  vi.stubEnv("ENABLE_BEDROCK", "false");
  vi.stubEnv("ENABLE_POLLY", "false");
  vi.stubEnv("TABLE_NAME", "");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("copilot intent parser (EN / HI / Hinglish)", () => {
  const defaults = { vehicleProfile: "2WD_SUV" as const, checkpointId: "manali" as const, hourOffset: 4 };

  it("parses the Hinglish hazard-log state mutation command", () => {
    const intent = parseCopilotIntent("Solang mein heavy slush hai, log kar do", defaults);
    expect(intent).toMatchObject({
      type: "LOG_HAZARD_REPORT", detectedLanguage: "hinglish", checkpointId: "solang", hazardType: "HEAVY_SLUSH"
    });
  });

  it("extracts vehicle, checkpoint and tomorrow-morning offset from Hinglish crossing questions", () => {
    expect(parseCopilotIntent("Kya main kal subah Alto se Sissu ja sakta hoon?", defaults)).toMatchObject({
      type: "CHECK_CROSSING", detectedLanguage: "hinglish",
      vehicleProfile: "2WD_HATCHBACK", checkpointId: "sissu", hourOffset: 26
    });
  });

  it("parses Devanagari, best-window, emergency and vehicle queries", () => {
    expect(parseCopilotIntent("क्या मैं सोलंग से सिस्सू जा सकता हूँ?", defaults)).toMatchObject({
      type: "CHECK_CROSSING", detectedLanguage: "hi", checkpointId: "sissu"
    });
    expect(parseCopilotIntent("क्या 4x4 से साउथ पोर्टल जाना सुरक्षित है?", defaults)).toMatchObject({
      type: "CHECK_CROSSING", detectedLanguage: "hi", checkpointId: "south_portal", vehicleProfile: "AWD_4X4_CHAINS"
    });
    expect(parseCopilotIntent("What is the best time to cross with 4x4 + chains?", defaults)).toMatchObject({
      type: "FIND_BEST_WINDOW", vehicleProfile: "AWD_4X4_CHAINS"
    });
    expect(parseCopilotIntent("Emergency numbers and next fuel after Manali?", defaults)).toMatchObject({
      type: "EMERGENCY_INFO", checkpointId: "manali"
    });
    expect(parseCopilotIntent("Is a 2WD SUV safe at North Portal at 08:30 am?", defaults)).toMatchObject({
      vehicleProfile: "2WD_SUV", checkpointId: "north_portal", hourOffset: 3
    });
  });
});

describe("verifyCopilotOutput numeric & verdict guard", () => {
  it("accepts deterministic templates across English, Hindi and all intents", () => {
    const whipsaw = getScenario("FORECAST_WHIPSAW");
    const queries = [
      ["Is it safe to drive to South Portal with 4x4 chains?", "en"],
      ["क्या 4x4 से साउथ पोर्टल जाना सुरक्षित है?", "hi"],
      ["What is the best window for 2WD hatchback?", "en"],
      ["Emergency contacts and fuel near Sissu?", "hi"],
      ["Solang mein heavy slush hai, log kar do", "en"]
    ] as const;
    for (const [query, language] of queries) {
      const result = resolveCopilotDeterministic(whipsaw, query, { language });
      expect(result.verification.verified, JSON.stringify(result.verification)).toBe(true);
      expect(result.verification.disallowedNumbers).toEqual([]);
    }
  });

  it("rejects hallucinated numbers not present in ground truth", () => {
    const forecast = getScenario("BLACK_ICE_MORNING");
    const result = resolveCopilotDeterministic(forecast, "Is a hatchback safe at South Portal?", { language: "en" });
    expect(result.groundTruth.status).toBe("NO_GO");
    expect(result.verification.verified).toBe(true);
    const hallucinated = "South Portal is NO-GO. Snowfall is 14.5 cm/hr and temperature is −3.4°C with wind 45 km/h.";
    const check = verifyCopilotOutput(hallucinated, result.groundTruth);
    expect(check.verified).toBe(false);
    expect(check.disallowedNumbers).toContain(14.5);
    expect(check.reasons.join(" ")).toContain("14.5");
  });

  it("rejects flipped verdicts on NO_GO and GO states but accepts explicit negation", () => {
    const forecast = getScenario("BLACK_ICE_MORNING");
    const blocked = resolveCopilotDeterministic(forecast, "Is a hatchback safe at South Portal?", { language: "en" });
    const flipped = verifyCopilotOutput("South Portal at 05:30 IST is safe to drive for a 2WD Hatchback.", blocked.groundTruth);
    expect(flipped.verified).toBe(false);
    expect(flipped.polarityViolation).toBe(true);
    expect(verifyCopilotOutput("South Portal is not safe to drive for a 2WD Hatchback at 05:30 IST.", blocked.groundTruth).verified).toBe(true);
    const hinglishFlip = verifyCopilotOutput("आप साउथ पोर्टल जा सकते हैं, कोई खतरा नहीं।", blocked.groundTruth);
    expect(hinglishFlip.verified).toBe(false);
    expect(hinglishFlip.polarityViolation).toBe(true);

    const clear = getScenario("BLUEBIRD_CLEAR");
    const ok = resolveCopilotDeterministic(clear, "Is a hatchback safe at South Portal in the afternoon?", { language: "en" });
    expect(ok.groundTruth.status).toBe("GO");
    expect(verifyCopilotOutput(ok.reply, ok.groundTruth).verified).toBe(true);
    const negativeFlip = verifyCopilotOutput("South Portal at 13:30 IST is not safe to drive — avoid driving.", ok.groundTruth);
    expect(negativeFlip.verified).toBe(false);
    expect(negativeFlip.polarityViolation).toBe(true);
  });

  it("rejects an empty response and handles Devanagari digits", () => {
    const forecast = getScenario("BLACK_ICE_MORNING");
    const result = resolveCopilotDeterministic(forecast, "Check South Portal hatchback", { language: "hi" });
    expect(verifyCopilotOutput("   ", result.groundTruth).verified).toBe(false);
    // Hindi template uses ASCII digits; replacing with Devanagari digits should still verify when numbers match.
    const withDevanagari = result.reply.replace(/\d/g, digit => "०१२३४५६७८९"[Number(digit)]!);
    expect(verifyCopilotOutput(withDevanagari, result.groundTruth).verified).toBe(true);
  });

  it("localizes user-facing Hindi verdicts and risk enums without raw enum fragments", () => {
    const blizzard = getScenario("ATAL_TUNNEL_BLIZZARD");
    const check = resolveCopilotDeterministic(blizzard, "क्या 4x4 से साउथ पोर्टल जाना सुरक्षित है?", {
      language: "hi", vehicleProfile: "AWD_4X4_CHAINS", checkpointId: "south_portal", hourOffset: 14
    });
    expect(check.groundTruth.status).toBe("CLOSED_LIKELY");
    expect(check.groundTruth.blackIceRisk).toBe("HIGH");
    expect(check.reply).toContain("Atal Tunnel South Portal");
    expect(check.reply).toContain("बंद होने की संभावना");
    expect(check.reply).toContain("उच्च");
    expect(check.reply).not.toMatch(/\b(?:CLOSED[_ ]LIKELY|NO[_ -]GO|HIGH|MODERATE|LOW|WHIPSAW|HEAVY_SLUSH)\b/);
    expect(check.verification.verified).toBe(true);

    const best = resolveCopilotDeterministic(blizzard, "What is the best window for 4x4 chains?", { language: "hi" });
    expect(best.groundTruth.intent).toBe("FIND_BEST_WINDOW");
    expect(best.reply).toContain("सबसे अच्छा विंडो");
    expect(best.reply).not.toMatch(/\b(?:GO|CAUTION|HOLD|NO_GO|CLOSED_LIKELY)\b/);
    expect(best.verification.verified).toBe(true);

    const hazard = resolveCopilotDeterministic(blizzard, "Solang mein heavy slush hai, log kar do", { language: "hi" });
    expect(hazard.reply).toContain("भारी स्लश");
    expect(hazard.reply).not.toMatch(/\b(?:HEAVY_SLUSH|DynamoDB|TTL)\b/);
    expect(hazard.verification.verified).toBe(true);
  });

  it("prepares verified hazard mutations with a 6-hour TTL and emergency contacts", () => {
    const forecast = getScenario("FORECAST_WHIPSAW");
    const hazard = resolveCopilotDeterministic(forecast, "Solang mein heavy slush hai, log kar do", { language: "en" });
    expect(hazard.groundTruth.hazard).toMatchObject({ checkpointId: "solang", hazardType: "HEAVY_SLUSH", ttlHours: 6 });
    expect(hazard.groundTruth.clientActions).toContainEqual({
      type: "LOG_HAZARD_REPORT", report: { checkpointId: "solang", hazardType: "HEAVY_SLUSH" }
    });
    expect(verifyCopilotOutput(hazard.reply, hazard.groundTruth).verified).toBe(true);

    const emergency = resolveCopilotDeterministic(forecast, "Emergency contacts and fuel near Sissu?", { language: "en" });
    expect(emergency.groundTruth.emergency?.contacts.map(contact => contact.number)).toContain("112");
    expect(emergency.groundTruth.emergency?.fuelWarning).toContain("Tandi");
    expect(emergency.reply).toContain("112");
    expect(verifyCopilotOutput(emergency.reply, emergency.groundTruth).verified).toBe(true);
  });
});

describe("backend copilot pipeline", () => {
  it("uses a Bedrock phrasing only after numeric and polarity verification passes", async () => {
    const forecast = getScenario("FORECAST_WHIPSAW");
    const request = { query: "Is 4x4 chains safe at South Portal?", language: "en" as const, scenarioId: forecast.id as "FORECAST_WHIPSAW" };
    const deterministic = buildDeterministicCopilotResponse(forecast, request);
    const good = await processCopilotRequest(request, {
      synthesize: false, bedrockPhraser: async () => deterministic.reply
    });
    expect(good.ok).toBe(true);
    if (!good.ok) throw new Error("expected ok");
    expect(good.response.source).toBe("BEDROCK_VERIFIED");
    expect(good.response.verified).toBe(true);
    expect(good.response.audioUrl).toBeNull();

    const bad = await processCopilotRequest(request, {
      synthesize: false, bedrockPhraser: async () => "South Portal is safe to drive with 99 cm of snow."
    });
    expect(bad.ok).toBe(true);
    if (!bad.ok) throw new Error("expected ok");
    expect(bad.response.source).toBe("DETERMINISTIC_FALLBACK");
    expect(bad.response.reply).toBe(copilotTemplateReply(bad.response.groundTruth));
    expect(bad.response.verified).toBe(true);
    expect(vi.mocked(console.log).mock.calls.some(([line]) => String(line).includes("CopilotVerificationFallback"))).toBe(true);
  });

  it("rejects malformed requests and handles Bedrock unavailability deterministically", async () => {
    const invalid = await processCopilotRequest({ query: "x" });
    expect(invalid).toMatchObject({ ok: false, code: 400 });
    const fallback = await processCopilotRequest({ query: "Best window for 2WD SUV?", scenarioId: "ATAL_TUNNEL_BLIZZARD", language: "hi" }, {
      synthesize: false, bedrockPhraser: async () => null
    });
    expect(fallback.ok).toBe(true);
    if (!fallback.ok) throw new Error("expected ok");
    expect(fallback.response.source).toBe("DETERMINISTIC_FALLBACK");
    expect(fallback.response.language).toBe("hi");
    expect(fallback.response.groundTruth.intent).toBe("FIND_BEST_WINDOW");
    expect(fallback.response.reply).toContain("सबसे अच्छा विंडो");
    expect(fallback.response.reply).not.toMatch(/\b(?:GO|CAUTION|HOLD|NO_GO|CLOSED_LIKELY|WHIPSAW)\b/);

    const hindiCheck = await processCopilotRequest({
      query: "क्या 4x4 से साउथ पोर्टल जाना सुरक्षित है?", scenarioId: "ATAL_TUNNEL_BLIZZARD",
      language: "hi", vehicleProfile: "AWD_4X4_CHAINS", checkpointId: "south_portal", hourOffset: 14
    }, { synthesize: false, bedrockPhraser: async () => null });
    expect(hindiCheck.ok).toBe(true);
    if (!hindiCheck.ok) throw new Error("expected ok");
    expect(hindiCheck.response.reply).toContain("बंद होने की संभावना");
    expect(hindiCheck.response.reply).toContain("उच्च");
    expect(hindiCheck.response.reply).not.toMatch(/\b(?:CLOSED[_ ]LIKELY|NO[_ -]GO|HIGH|MODERATE|LOW|WHIPSAW|HEAVY_SLUSH)\b/);
    expect(hindiCheck.response.reply).not.toMatch(/active snow|dry corridor|whiteout|portal closure/i);
  });

  it("serves the guest Copilot route without audio by default and returns the hazard client action", async () => {
    vi.stubEnv("ENABLE_POLLY", "true");
    vi.stubEnv("ENABLE_COPILOT_AUDIO", undefined);
    vi.stubEnv("BUCKET_NAME", "test-bucket");
    const s3Send = vi.spyOn(s3, "send").mockRejectedValue(new Error("Unexpected Copilot audio cache request"));
    const body = JSON.stringify({
      query: "Solang mein heavy slush hai, log kar do", language: "en",
      scenarioId: "FORECAST_WHIPSAW", vehicleProfile: "2WD_SUV", checkpointId: "manali", hourOffset: 3
    });
    const result = await handler({
      routeKey: "POST /api/copilot",
      body,
      requestContext: { requestId: "copilot-test", http: { sourceIp: "198.51.100.7" } }
    } as APIGatewayProxyEventV2);
    expect(result.statusCode).toBe(200);
    const data = JSON.parse(result.body);
    expect(data).toMatchObject({
      verified: true, source: "DETERMINISTIC_FALLBACK", intent: "LOG_HAZARD_REPORT",
      language: "en", detectedLanguage: "hinglish", audioUrl: null
    });
    expect(data.clientActions).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "SELECT_CHECKPOINT", checkpointId: "solang" }),
      { type: "LOG_HAZARD_REPORT", report: { checkpointId: "solang", hazardType: "HEAVY_SLUSH" } }
    ]));
    expect(data.groundTruth.hazard).toMatchObject({ checkpointId: "solang", hazardType: "HEAVY_SLUSH", ttlHours: 6 });
    expect(s3Send).not.toHaveBeenCalled();
    expect((await route("POST /api/copilot", {}, "{bad")).statusCode).toBe(400);
    expect((await route("POST /api/copilot", {}, body.padEnd(8193))).statusCode).toBe(413);
  });
});

// Keep buildCopilotGroundTruth referenced for direct API consumers/tests.
describe("copilot ground truth API", () => {
  it("builds the same ground truth through the explicit helper", () => {
    const forecast = getScenario("FORECAST_WHIPSAW");
    const intent = parseCopilotIntent("Best window for 4x4 chains?", {
      vehicleProfile: "2WD_SUV", checkpointId: "manali", hourOffset: 0
    });
    const truth = buildCopilotGroundTruth(forecast, intent, "en");
    expect(truth.bestWindow?.headline).toContain("IST");
    expect(copilotTemplateReply(truth)).toContain("Best crossing window");
  });
});

const LIVE_DATE = "2026-12-20";
const LIVE_RUN = "2026-12-19T18:00:00Z";
const LIVE_CHECKPOINT_IDS = ["manali", "solang", "south", "north", "sissu"] as const;

function liveHead(date = LIVE_DATE, runTimeUtc = LIVE_RUN, mode = "LIVE") {
  const windows = [0, 1, 2, 3].map(slot => ({
    slot, windowDate: date, runTimeUtc,
    checkpoints: LIVE_CHECKPOINT_IDS.map((id, cpIndex) => {
      const hours = [0, 1, 2].map(h => ({
        snow: Number((0.1 + slot * 0.1 + cpIndex * 0.05 + h * 0.01).toFixed(2)),
        air: Number((3 - cpIndex - slot * 0.25 - h * 0.1).toFixed(2)),
        gust: 10 + cpIndex + slot + h
      }));
      return {
        id, hours,
        snowfallCm: Number(hours.reduce((sum, h) => sum + h.snow, 0).toFixed(2)),
        tempC: Math.min(...hours.map(h => h.air)),
        gustKmh: Math.max(...hours.map(h => h.gust)),
        blackIceRisk: id === "south" || id === "north" || id === "sissu"
      };
    })
  }));
  return { mode, runTimeUtc, windowDate: date, isStale: false, windows };
}

describe("Copilot forecast context contract", () => {
  it("validates LIVE/REPLAY contexts strictly while keeping scenarioId optional", () => {
    expect(CopilotRequestSchema.safeParse({
      query: "Is South Portal safe?", scenarioId: "FORECAST_WHIPSAW"
    }).success).toBe(true);
    expect(CopilotRequestSchema.safeParse({
      query: "Is South Portal safe?", context: { mode: "LIVE", date: LIVE_DATE, slot: 2 }
    }).success).toBe(true);
    expect(CopilotRequestSchema.safeParse({
      query: "Is South Portal safe?",
      context: {
        mode: "REPLAY", date: "2026-12-10", slot: 0,
        replayId: "123e4567-e89b-42d3-a456-426614174000", runTimeUtc: LIVE_RUN
      }
    }).success).toBe(true);
    expect(CopilotRequestSchema.safeParse({
      query: "Is South Portal safe?", context: { mode: "LIVE", date: LIVE_DATE, slot: 4 }
    }).success).toBe(false);
    expect(CopilotRequestSchema.safeParse({
      query: "Is South Portal safe?", context: { mode: "LIVE", date: "2026-02-30", slot: 0 }
    }).success).toBe(false);
    expect(CopilotRequestSchema.safeParse({
      query: "Is South Portal safe?", context: { mode: "LIVE", date: LIVE_DATE, slot: 0, extra: true }
    }).success).toBe(false);
  });

  it("converts a live head deterministically and reports unavailable visibility", () => {
    const forecast = copilotForecastFromHead(liveHead());
    expect(forecast).toMatchObject({
      id: `LIVE:${LIVE_DATE}`, label: "Live forecast · 20 Dec 2026",
      date: LIVE_DATE, baseTimeIso: `${LIVE_DATE}T00:00:00Z`
    });
    expect((forecast as { visibilityAvailable?: boolean }).visibilityAvailable).toBe(false);
    expect(forecast.hours).toHaveLength(60);
    expect(new Set(forecast.hours.map(point => point.checkpointId))).toEqual(new Set([
      "manali", "solang", "south_portal", "north_portal", "sissu"
    ]));
    const south = forecast.hours.find(point => point.checkpointId === "south_portal" && point.hourOffset === 0)!;
    expect(south).toMatchObject({
      snowCmPerHr: 0.2, tempC: 1, windKmh: 12, visibilityM: 2000, providerSnowCm: [0.2, 0.2, 0.2]
    });
    // Rolling 24h accumulation uses available hourly snowfall only.
    const southHour4 = forecast.hours.find(point => point.checkpointId === "south_portal" && point.hourOffset === 4)!;
    expect(southHour4.snowCmPerHr).toBe(0.31);
    expect(southHour4.recentSnow24hCm).toBeCloseTo(0.2 + 0.21 + 0.22 + 0.3 + 0.31, 2);

    const replay = copilotForecastFromHead(liveHead("2026-12-10", LIVE_RUN, "REPLAY"));
    expect(replay).toMatchObject({ id: "REPLAY:2026-12-10", label: "Dec 10 replay" });
  });

  it("answers LIVE context questions from live numbers, not the Whipsaw scenario", async () => {
    vi.stubEnv("TABLE_NAME", "");
    const context = { mode: "LIVE" as const, date: LIVE_DATE, slot: 0, runTimeUtc: LIVE_RUN };
    let seenContext: unknown;
    const outcome = await processCopilotRequest({
      query: "Is a 2WD hatchback safe at South Portal?", language: "en",
      context, vehicleProfile: "2WD_HATCHBACK", checkpointId: "south_portal", hourOffset: 0
    }, {
      synthesize: false, bedrockPhraser: async () => null,
      loadForecast: async received => {
        seenContext = received;
        return copilotForecastFromHead(liveHead());
      }
    });
    expect(seenContext).toEqual(context);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error("expected ok");
    const { response } = outcome;
    expect(response).toMatchObject({
      verified: true, source: "DETERMINISTIC_FALLBACK", language: "en"
    });
    expect(response.groundTruth).toMatchObject({
      scenarioId: `LIVE:${LIVE_DATE}`, scenarioLabel: "Live forecast · 20 Dec 2026",
      checkpointId: "south_portal", status: "NO_GO", blackIceRisk: "HIGH",
      providerSpread: "AGREE", snowCmPerHr: 0.2, tempC: 1, windKmh: 12,
      visibilityAvailable: false, reportedCheckpointCount: 5
    });
    expect(response.reply).toContain("0.20 cm/hr");
    expect(response.reply).toContain("1.0°C");
    expect(response.reply).toContain("12 km/h");
    expect(response.reply).toContain("Visibility not reported in live snapshot");
    expect(response.reply).not.toContain("Forecast Whipsaw");
    expect(response.reply).not.toContain("visibility 2,000 m");
    expect(response.verification.verified).toBe(true);
    expect(response.verification.disallowedNumbers).toEqual([]);
  });

  it("stays verified for LIVE best-window questions with five reported checkpoints", async () => {
    expect(getScenario("FORECAST_WHIPSAW").id).toBe("FORECAST_WHIPSAW");
    const result = resolveCopilotDeterministic(
      copilotForecastFromHead(liveHead()),
      "What is the best crossing window for 4x4 chains?", { language: "en" }
    );
    expect(result.verification.verified).toBe(true);
    expect(result.groundTruth.bestWindow?.reason).toContain("12 consecutive hours");
    expect(result.groundTruth.bestWindow?.reason).not.toContain("six");
    expect(result.groundTruth.bestWindow?.endIso).toBe("2026-12-20T12:00:00.000Z");
    expect(result.groundTruth.visibilityAvailable).toBe(false);
    expect(result.groundTruth.reportedCheckpointCount).toBe(5);
    expect(result.reply).toContain("12 consecutive hours");
    expect(result.reply).not.toContain("Forecast Whipsaw");
  });

  it("does not invent Dhundi weather on a live snapshot", async () => {
    vi.stubEnv("TABLE_NAME", "");
    const context = { mode: "LIVE" as const, date: LIVE_DATE, slot: 0 };
    for (const [query, language, expected] of [
      ["Is Dhundi safe for 4x4 chains?", "en", "Dhundi is only available in simulated scenario forecasts"],
      ["क्या ढुंडी जाना सुरक्षित है?", "hi", "ढुंडी केवल सिम्युलेटेड परिदृश्य पूर्वानुमानों में उपलब्ध है"]
    ] as const) {
      const outcome = await processCopilotRequest({
        query, language, context, checkpointId: "dhundi", hourOffset: 1
      }, {
        synthesize: false, bedrockPhraser: async () => null,
        loadForecast: async () => copilotForecastFromHead(liveHead())
      });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) throw new Error("expected ok");
      expect(outcome.response.groundTruth).toMatchObject({
        checkpointId: "dhundi", checkpointUnavailable: true, bestWindow: null
      });
      expect(outcome.response.reply).toContain(expected);
      expect(outcome.response.reply).not.toMatch(/\d/);
      expect(outcome.response.verified).toBe(true);
      expect(outcome.response.verification.disallowedNumbers).toEqual([]);
    }
  });

  it("returns explicit errors for missing loaders, missing heads and run-time conflicts", async () => {
    const context = { mode: "LIVE" as const, date: LIVE_DATE, slot: 0, runTimeUtc: LIVE_RUN };
    const request = { query: "Is South Portal safe?", context, checkpointId: "south_portal" };

    const noLoader = await processCopilotRequest(request, { synthesize: false, bedrockPhraser: async () => null });
    expect(noLoader).toMatchObject({ ok: false, code: 400 });

    const missing = await processCopilotRequest(request, {
      synthesize: false, bedrockPhraser: async () => null, loadForecast: async () => null
    });
    expect(missing).toEqual({
      ok: false, code: 404, error: "No verified forecast is available for this Copilot question."
    });

    const conflict = await processCopilotRequest(request, {
      synthesize: false, bedrockPhraser: async () => null,
      loadForecast: async () => { throw new CopilotForecastConflictError(); }
    });
    expect(conflict).toEqual({
      ok: false, code: 409, error: "Forecast changed. Refresh before asking Copilot."
    });

    const failure = await processCopilotRequest(request, {
      synthesize: false, bedrockPhraser: async () => null,
      loadForecast: async () => { throw Object.assign(new Error("boom"), { name: "ProvisionedThroughputExceededException" }); }
    });
    expect(failure).toMatchObject({ ok: false, code: 503 });
  });

  it("resolves latest heads in the API route for LIVE and isolated REPLAY contexts", async () => {
    vi.stubEnv("TABLE_NAME", "passshift");
    const liveSend = vi.spyOn(db, "send")
      .mockResolvedValueOnce({ Item: liveHead() } as never)
      .mockResolvedValueOnce({ Attributes: { requests: 1, tokens: 0 } } as never);
    const liveResult = await route("POST /api/copilot", {}, JSON.stringify({
      query: "Is a 2WD hatchback safe at South Portal?", language: "en",
      context: { mode: "LIVE", date: LIVE_DATE, slot: 0, runTimeUtc: LIVE_RUN },
      vehicleProfile: "2WD_HATCHBACK", checkpointId: "south_portal", hourOffset: 0
    }));
    expect(liveResult.statusCode).toBe(200);
    const liveBody = JSON.parse(liveResult.body);
    expect(liveBody).toMatchObject({
      verified: true,
      groundTruth: { scenarioId: `LIVE:${LIVE_DATE}`, visibilityAvailable: false }
    });
    expect(liveBody.reply).toContain("Visibility not reported in live snapshot");
    expect(liveSend.mock.calls[0]![0]).toBeInstanceOf(GetCommand);
    expect((liveSend.mock.calls[0]![0] as GetCommand).input.Key?.PK).toContain(`#DATE#${LIVE_DATE}`);
    expect(liveSend.mock.calls[1]![0]).toBeInstanceOf(UpdateCommand);

    const replayId = "123e4567-e89b-42d3-a456-426614174000";
    liveSend.mockClear();
    const replaySend = vi.spyOn(db, "send")
      .mockResolvedValueOnce({ Item: liveHead("2026-12-10", "2026-12-09T18:00:00Z", "REPLAY") } as never)
      .mockResolvedValueOnce({ Attributes: { requests: 1, tokens: 0 } } as never);
    const replayResult = await route("POST /api/copilot", {}, JSON.stringify({
      query: "Is a 2WD hatchback safe at South Portal?", language: "en",
      context: { mode: "REPLAY", date: "2026-12-10", slot: 0, replayId },
      vehicleProfile: "2WD_HATCHBACK", checkpointId: "south_portal", hourOffset: 0
    }));
    expect(replayResult.statusCode).toBe(200);
    expect(JSON.parse(replayResult.body).groundTruth).toMatchObject({
      scenarioId: "REPLAY:2026-12-10", scenarioLabel: "Dec 10 replay"
    });
    expect((replaySend.mock.calls[0]![0] as GetCommand).input.Key?.PK).toContain(`FAULT_TEST#REPLAY#${replayId}`);
  });

  it("maps missing heads to 404 and changed runs to 409 in the Copilot route", async () => {
    vi.stubEnv("TABLE_NAME", "passshift");
    const body = JSON.stringify({
      query: "Is South Portal safe?", context: { mode: "LIVE", date: LIVE_DATE, slot: 0, runTimeUtc: LIVE_RUN }
    });
    vi.spyOn(db, "send").mockResolvedValueOnce({} as never);
    const missing = await route("POST /api/copilot", {}, body);
    expect(missing.statusCode).toBe(404);
    expect(JSON.parse(missing.body)).toEqual({
      error: "No verified forecast is available for this Copilot question."
    });

    vi.spyOn(db, "send").mockResolvedValueOnce({
      Item: liveHead(LIVE_DATE, "2026-12-19T12:00:00Z")
    } as never);
    const conflict = await route("POST /api/copilot", {}, body);
    expect(conflict.statusCode).toBe(409);
    expect(JSON.parse(conflict.body)).toEqual({
      error: "Forecast changed. Refresh before asking Copilot."
    });

    vi.spyOn(db, "send").mockResolvedValueOnce({
      Item: liveHead("2026-12-21", LIVE_RUN)
    } as never);
    const wrongDate = await route("POST /api/copilot", {}, body);
    expect(wrongDate.statusCode).toBe(404);
  });
});
