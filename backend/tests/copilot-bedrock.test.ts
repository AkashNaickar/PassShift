import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildDeterministicCopilotResponse, getScenario } from "@passshift/shared";

const { bedrockSend, converseInputs } = vi.hoisted(() => ({
  bedrockSend: vi.fn(),
  converseInputs: [] as unknown[]
}));

vi.mock("@aws-sdk/client-bedrock-runtime", () => ({
  BedrockRuntimeClient: class {
    send(command: { input: unknown }) {
      converseInputs.push(command.input);
      return bedrockSend(command);
    }
  },
  ConverseCommand: class {
    input: unknown;
    constructor(input: unknown) {
      this.input = input;
    }
  }
}));

vi.mock("../src/lib/systemHealth", () => ({
  ssm: {
    send: async () => ({ Parameter: { Value: "unit-test-stub" } })
  }
}));

import { processCopilotRequest } from "../src/lib/copilot";

beforeEach(() => {
  converseInputs.length = 0;
  bedrockSend.mockReset();
  vi.stubEnv("ENABLE_BEDROCK", "true");
  vi.stubEnv("ENABLE_GROQ", "true");
  vi.stubEnv("GROQ_MODEL_ID", "openai/gpt-oss-20b");
  vi.stubEnv("BEDROCK_MODEL_ID", "amazon.nova-lite-v1:0");
  vi.stubEnv("BEDROCK_GUARDRAIL_ID", "guardrail-abc");
  vi.stubEnv("BEDROCK_GUARDRAIL_VERSION", "3");
  vi.stubEnv("ENABLE_POLLY", "false");
  vi.stubEnv("TABLE_NAME", "");
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("guarded Bedrock Converse primary", () => {
  it("uses Converse with the real model and guardrail and reports BEDROCK_VERIFIED metadata", async () => {
    const request = {
      query: "Is 4x4 chains safe at South Portal?",
      language: "en" as const,
      scenarioId: "FORECAST_WHIPSAW" as const
    };
    const deterministic = buildDeterministicCopilotResponse(getScenario("FORECAST_WHIPSAW"), request);
    bedrockSend.mockResolvedValue({
      stopReason: "end_turn",
      output: { message: { content: [{ text: deterministic.reply }] } },
      usage: { inputTokens: 12, outputTokens: 8 }
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await processCopilotRequest(request, { synthesize: false });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(result.response.source).toBe("BEDROCK_VERIFIED");
    expect(result.response.modelId).toBe("amazon.nova-lite-v1:0");
    expect(result.response.guardrailId).toBe("guardrail-abc");
    expect(result.response.guardrailVersion).toBe("3");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(converseInputs).toHaveLength(1);
    expect(converseInputs[0]).toMatchObject({
      modelId: "amazon.nova-lite-v1:0",
      guardrailConfig: { guardrailIdentifier: "guardrail-abc", guardrailVersion: "3" }
    });
    const input = converseInputs[0] as {
      messages: { role: string; content: { guardContent?: { text?: { text?: string } }; text?: string }[] }[];
    };
    const content = input.messages[0]?.content ?? [];
    expect(content).toHaveLength(2);
    expect(content[0]?.guardContent?.text?.text).toBe(request.query);
    expect(content[1]?.guardContent).toBeUndefined();
    const reference = JSON.parse(content[1]?.text ?? "{}") as {
      snowAccumulationCm?: { portal3hCm?: number; checkpoint3hCm?: number };
    };
    expect(JSON.stringify(reference)).not.toContain(request.query);
    expect(reference.snowAccumulationCm?.portal3hCm).toBe(result.response.groundTruth.portalSnowAccumulationCm);
    expect(reference.snowAccumulationCm?.checkpoint3hCm).toBe(result.response.groundTruth.windowSnowAccumulationCm);
    expect(typeof reference.snowAccumulationCm?.portal3hCm).toBe("number");
    expect(content[1]?.text).toContain(String(reference.snowAccumulationCm?.portal3hCm));
  });

  it("stops with deterministic fallback and never calls Groq when Bedrock guardrail intervenes", async () => {
    const request = {
      query: "Check ZEBRA-TOKEN road status at South Portal?",
      language: "en" as const,
      scenarioId: "FORECAST_WHIPSAW" as const
    };
    const deterministic = buildDeterministicCopilotResponse(getScenario("FORECAST_WHIPSAW"), request);
    bedrockSend.mockResolvedValue({
      stopReason: "guardrail_intervened",
      output: { message: { content: [{ text: "blocked" }] } },
      usage: { inputTokens: 12, outputTokens: 2 }
    });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: deterministic.reply } }],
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
    expect(result.response.reply).toBe(deterministic.reply);
    expect(fetchMock).not.toHaveBeenCalled();
    const input = converseInputs[0] as {
      messages: { content: { guardContent?: { text?: { text?: string } }; text?: string }[] }[];
    };
    const content = input.messages[0]?.content ?? [];
    expect(content[0]?.guardContent?.text?.text).toBe(request.query);
    expect(content[1]?.text).not.toContain("ZEBRA-TOKEN");
    expect(content[1]?.text).not.toContain(request.query);
  });

  it("records a request-local THROTTLED attempt when Converse throttles and Groq answers", async () => {
    const request = {
      query: "Is 4x4 chains safe at South Portal?",
      language: "en" as const,
      scenarioId: "FORECAST_WHIPSAW" as const
    };
    const deterministic = buildDeterministicCopilotResponse(getScenario("FORECAST_WHIPSAW"), request);
    bedrockSend.mockRejectedValue(Object.assign(new Error("Rate exceeded SECRET-TOKEN"), { name: "ThrottlingException" }));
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
    expect(result.response.bedrockAttempt).toEqual({
      status: "THROTTLED",
      modelId: "amazon.nova-lite-v1:0",
      guardrailId: "guardrail-abc",
      guardrailVersion: "3"
    });
    expect(JSON.stringify(result.response)).not.toContain("SECRET-TOKEN");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("tries Groq when Bedrock is unavailable", async () => {
    const request = {
      query: "Is 4x4 chains safe at South Portal?",
      language: "en" as const,
      scenarioId: "FORECAST_WHIPSAW" as const
    };
    const deterministic = buildDeterministicCopilotResponse(getScenario("FORECAST_WHIPSAW"), request);
    bedrockSend.mockRejectedValue(new Error("ThrottlingException"));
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
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("tries Groq after a Bedrock reply fails verification", async () => {
    const request = {
      query: "Is 4x4 chains safe at South Portal?",
      language: "en" as const,
      scenarioId: "FORECAST_WHIPSAW" as const
    };
    const deterministic = buildDeterministicCopilotResponse(getScenario("FORECAST_WHIPSAW"), request);
    bedrockSend.mockResolvedValue({
      stopReason: "end_turn",
      output: { message: { content: [{ text: "South Portal is safe to drive with 99 cm of snow." }] } },
      usage: { inputTokens: 12, outputTokens: 8 }
    });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: deterministic.reply } }],
      usage: { prompt_tokens: 12, completion_tokens: 8 }
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await processCopilotRequest(request, { synthesize: false });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected ok");
    expect(result.response.source).toBe("GROQ_VERIFIED");
    expect(result.response.guardrailId).toBeNull();
    expect(result.response.guardrailVersion).toBeNull();
  });
});
