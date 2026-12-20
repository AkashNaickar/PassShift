import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDeterministicCopilotResponse, copilotTemplateReply, getScenario
} from "@passshift/shared";

vi.mock("../src/lib/systemHealth", () => ({
  ssm: {
    send: async () => ({ Parameter: { Value: "unit-test-stub" } })
  }
}));

import {
  buildCopilotPhrasingGroundTruth, processCopilotRequest, verifyCopilotOutput
} from "../src/lib/copilot";

beforeEach(() => {
  vi.stubEnv("ENABLE_BEDROCK", "false");
  vi.stubEnv("ENABLE_GROQ", "true");
  vi.stubEnv("GROQ_MODEL_ID", "openai/gpt-oss-20b");
  vi.stubEnv("ENABLE_POLLY", "false");
  vi.stubEnv("TABLE_NAME", "");
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Groq copilot phrasal fallback chain", () => {
  it("uses Groq phrasing only after ground-truth verification passes", async () => {
    const forecast = getScenario("FORECAST_WHIPSAW");
    const request = {
      query: "Is 4x4 chains safe at South Portal?",
      language: "en" as const,
      scenarioId: "FORECAST_WHIPSAW" as const
    };
    const deterministic = buildDeterministicCopilotResponse(forecast, request);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: deterministic.reply } }],
      usage: { prompt_tokens: 12, completion_tokens: 8 }
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await processCopilotRequest(request, { synthesize: false });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(result.response.source).toBe("GROQ_VERIFIED");
    expect(result.response.modelId).toBe("openai/gpt-oss-20b");
    expect(result.response.guardrailId).toBeNull();
    expect(result.response.guardrailVersion).toBeNull();
    expect(result.response.verified).toBe(true);
    expect(result.response.reply).toBe(deterministic.reply);
    expect(result.response.audioUrl).toBeNull();
    expect(verifyCopilotOutput(result.response.reply, result.response.groundTruth).verified).toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect((options.headers as Record<string, string>).Authorization).toBe("Bearer unit-test-stub");
    expect(options.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(String(options.body));
    expect(body).toMatchObject({
      model: "openai/gpt-oss-20b",
      reasoning_effort: "low",
      include_reasoning: false,
      temperature: 0.25,
      max_completion_tokens: 600,
      stream: false
    });
    expect(body.messages[0].role).toBe("system");
    expect(typeof body.messages[0].content).toBe("string");
    const systemPrompt = String(body.messages[0].content);
    expect(systemPrompt).toContain("PassShift Dispatch");
    expect(systemPrompt).toContain("live reference data");
    expect(systemPrompt).toContain("not a template to recite verbatim");
    expect(systemPrompt).toContain("Plain text only");
    expect(systemPrompt).toContain("one to three");
    expect(body.messages[1].role).toBe("user");
    const userPayload = JSON.parse(body.messages[1].content);
    expect(userPayload).toMatchObject({ language: "en", question: request.query });
    const sentTruth = userPayload.groundTruth;
    expect(sentTruth.checkpoint).toMatchObject({
      name: expect.any(String), elevationM: expect.any(Number), status: expect.any(String), statusLabel: expect.any(String)
    });
    expect(sentTruth.metrics).toMatchObject({
      effectiveSnowCm: expect.any(Number), temperatureC: expect.any(Number),
      windowPeakWindGustKmh: expect.any(Number), thresholdReasons: expect.any(Array)
    });
    expect(sentTruth.crossingWindows).toHaveLength(4);
    expect(sentTruth.crossingWindows.every((window: { time: string; statusLabel: string }) =>
      /^\d\d:\d\d–\d\d:\d\d$/.test(window.time) && typeof window.statusLabel === "string")).toBe(true);
    expect(typeof sentTruth.bestRecommendedWindow).toBe("string");
    expect(sentTruth.vehicleUpgrade).toMatchObject({
      toVehicleProfile: "AWD_4X4_CHAINS", status: expect.any(String), changesVerdict: expect.any(Boolean)
    });
    expect(verifyCopilotOutput(`South Portal elevation ${sentTruth.checkpoint.elevationM} m. ${deterministic.reply}`, sentTruth).verified).toBe(true);
    expect(verifyCopilotOutput(`${deterministic.reply} 9999 cm snow.`, sentTruth).verified).toBe(false);
  });

  it("verifies enriched groundTruth numbers while rejecting verdict flips and invented numbers", () => {
    const forecast = getScenario("BLACK_ICE_MORNING");
    const request = {
      query: "Is a hatchback safe at South Portal?",
      language: "en" as const,
      scenarioId: "BLACK_ICE_MORNING" as const
    };
    const base = buildDeterministicCopilotResponse(forecast, request);
    const truth = buildCopilotPhrasingGroundTruth(forecast, base.groundTruth, base.groundTruth.humanEquivalent);
    expect(truth.status).toBe("NO_GO");
    expect(truth.crossingWindows).toHaveLength(4);
    expect(truth.crossingWindows[0]).toMatchObject({ statusLabel: "HOLD" });
    expect(verifyCopilotOutput(`${base.reply} South Portal elevation ${truth.checkpoint.elevationM} m.`, truth).verified).toBe(true);
    const flipped = verifyCopilotOutput("South Portal at 05:30 IST is safe to drive for a 2WD Hatchback.", truth);
    expect(flipped.verified).toBe(false);
    expect(flipped.polarityViolation).toBe(true);
    const invented = verifyCopilotOutput(`${base.reply} Snowfall is 14.5 cm/hr.`, truth);
    expect(invented.verified).toBe(false);
    expect(invented.disallowedNumbers).toContain(14.5);
  });

  it("falls back deterministically when Groq returns 429", async () => {
    const request = {
      query: "What is the best crossing window for 4x4 with chains?",
      language: "en" as const,
      scenarioId: "FORECAST_WHIPSAW" as const
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      error: { message: "rate limit exceeded" }
    }), { status: 429, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await processCopilotRequest(request, { synthesize: false });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.response.source).toBe("DETERMINISTIC_FALLBACK");
    expect(result.response.verified).toBe(true);
    expect(result.response.audioUrl).toBeNull();
    expect(result.response.reply).toBe(copilotTemplateReply(result.response.groundTruth));
  });

  it("falls back deterministically when Groq times out", async () => {
    const request = {
      query: "Hatchback to South Portal?",
      language: "en" as const,
      scenarioId: "FORECAST_WHIPSAW" as const
    };
    const fetchMock = vi.fn(async (): Promise<Response> => {
      throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await processCopilotRequest(request, { synthesize: false });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.response.source).toBe("DETERMINISTIC_FALLBACK");
    expect(result.response.verified).toBe(true);
    expect(result.response.audioUrl).toBeNull();
  });

  it("matches hero portal snow accumulation instead of peak rate times three", () => {
    const forecast = getScenario("ATAL_TUNNEL_BLIZZARD");
    const request = {
      query: "Is 4x4 chains safe at South Portal?",
      language: "en" as const,
      scenarioId: "ATAL_TUNNEL_BLIZZARD" as const,
      checkpointId: "south_portal" as const,
      hourOffset: 8
    };
    const base = buildDeterministicCopilotResponse(forecast, request);
    const truth = buildCopilotPhrasingGroundTruth(forecast, base.groundTruth, base.groundTruth.humanEquivalent);
    // Window 2 covers offsets 6,7,8. Storm starts at offset 8 at 60% intensity.
    expect(truth.windowSnowAccumulationCm).toBeCloseTo(2.52, 2);
    expect(truth.portalSnowAccumulationCm).toBeCloseTo(2.64, 2);
    expect(truth.metrics.effectiveSnowCm).toBeCloseTo(2.64, 2);
    expect(truth.metrics.windowPeakSnowfallCmPerHr).toBeCloseTo(2.52, 2);
    expect(truth.metrics.effectiveSnowCm).not.toBeCloseTo((truth.metrics.windowPeakSnowfallCmPerHr ?? 0) * 3, 2);
  });

  it("falls back deterministically when Groq returns unverifiable text", async () => {
    const request = {
      query: "Is 4x4 chains safe at South Portal?",
      language: "en" as const,
      scenarioId: "FORECAST_WHIPSAW" as const
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: "South Portal is safe to drive with 99 cm of snow." } }],
      usage: { prompt_tokens: 12, completion_tokens: 8 }
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await processCopilotRequest(request, { synthesize: false });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(result.response.source).toBe("DETERMINISTIC_FALLBACK");
    expect(result.response.modelId).toBeNull();
    expect(result.response.guardrailId).toBeNull();
    expect(result.response.guardrailVersion).toBeNull();
    expect(result.response.verified).toBe(true);
  });

  it("does not call Bedrock without a guardrail and reports Groq provenance honestly", async () => {
    vi.stubEnv("ENABLE_BEDROCK", "true");
    vi.stubEnv("BEDROCK_MODEL_ID", "amazon.nova-lite-v1:0");
    vi.stubEnv("BEDROCK_GUARDRAIL_ID", "");
    const request = {
      query: "Is 4x4 chains safe at South Portal?",
      language: "en" as const,
      scenarioId: "FORECAST_WHIPSAW" as const
    };
    const deterministic = buildDeterministicCopilotResponse(getScenario("FORECAST_WHIPSAW"), request);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: deterministic.reply } }],
      usage: { prompt_tokens: 12, completion_tokens: 8 }
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await processCopilotRequest(request, { synthesize: false });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.response.source).toBe("GROQ_VERIFIED");
    expect(result.response.modelId).toBe("openai/gpt-oss-20b");
  });
});
