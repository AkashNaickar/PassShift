import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDeterministicCopilotResponse, copilotTemplateReply, getScenario, verifyCopilotOutput
} from "@passshift/shared";

vi.mock("../src/lib/systemHealth", () => ({
  ssm: {
    send: async () => ({ Parameter: { Value: "unit-test-stub" } })
  }
}));

import { processCopilotRequest } from "../src/lib/copilot";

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
    expect(result.response.source).toBe("BEDROCK_VERIFIED");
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
      temperature: 0.2,
      max_completion_tokens: 600,
      stream: false
    });
    expect(body.messages[0].role).toBe("system");
    expect(typeof body.messages[0].content).toBe("string");
    expect(body.messages[1].role).toBe("user");
    expect(JSON.parse(body.messages[1].content)).toMatchObject({ language: "en", question: request.query });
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
});
