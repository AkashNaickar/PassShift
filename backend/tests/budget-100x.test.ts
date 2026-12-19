import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { buildDriverBrief, computeSuite } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";
import { db } from "../src/lib/dynamo";
import {
  consumeCopilotBudget, recordAudioMetric, recordCopilotTokens
} from "../src/lib/budget";
import { audioBrief, audioKey, KillSwitchError } from "../src/lib/audio";
import { copilotResponseTokens, processCopilotRequest } from "../src/lib/copilot";
import { s3 } from "../src/lib/s3";
import { handler } from "../src/handlers/api";

const failure = (name: string) => Object.assign(new Error(name), { name });

beforeEach(() => {
  vi.stubEnv("TABLE_NAME", "passshift");
  vi.stubEnv("DAILY_REQUEST_CAP", "2000");
  vi.stubEnv("DAILY_TOKEN_CAP", "50000");
  vi.stubEnv("BUCKET_NAME", "test-bucket");
  vi.stubEnv("ENABLE_POLLY", "false");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const IST_DAY_MS = Date.parse("2026-12-19T19:00:00Z"); // 2026-12-20 00:30 IST

describe("FinOps Copilot budget enforcement", () => {
  it("skips DynamoDB entirely when TABLE_NAME is unset", async () => {
    vi.stubEnv("TABLE_NAME", "");
    const send = vi.spyOn(db, "send");
    const decision = await consumeCopilotBudget(IST_DAY_MS);
    expect(decision).toMatchObject({ allowed: true, reason: "unconfigured" });
    expect(send).not.toHaveBeenCalled();
  });

  it("atomically increments the IST daily request counter and returns ALL_NEW", async () => {
    const send = vi.spyOn(db, "send")
      .mockResolvedValueOnce({ Attributes: { requests: 5, tokens: 100 } } as never);
    const decision = await consumeCopilotBudget(IST_DAY_MS);
    expect(decision).toEqual({
      allowed: true, reason: "ok", requestsUsed: 5, tokensUsed: 100,
      requestsCap: 2000, tokensCap: 50000
    });
    const command = send.mock.calls[0]![0] as UpdateCommand;
    expect(command).toBeInstanceOf(UpdateCommand);
    expect(command.input.TableName).toBe("passshift");
    expect(command.input.Key).toEqual({ PK: "BUDGET#DAILY#2026-12-20", SK: "COUNTERS" });
    expect(command.input.ReturnValues).toBe("ALL_NEW");
    expect(command.input.UpdateExpression).toContain("ADD requests");
    expect(command.input.ExpressionAttributeValues).toMatchObject({
      ":one": 1, ":expiresAt": Math.floor(IST_DAY_MS / 1000) + 2 * 24 * 60 * 60
    });
  });

  it("enforces request and token caps and emits DailyBudgetCapExceeded", async () => {
    vi.stubEnv("DAILY_REQUEST_CAP", "5");
    vi.spyOn(db, "send")
      .mockResolvedValueOnce({ Attributes: { requests: 6, tokens: 10 } } as never)
      .mockResolvedValueOnce({ Attributes: { requests: 5, tokens: 10 } } as never);
    const overRequestCap = await consumeCopilotBudget(IST_DAY_MS);
    expect(overRequestCap).toMatchObject({ allowed: false, reason: "cap", requestsUsed: 6, requestsCap: 5 });
    const logs = vi.mocked(console.log).mock.calls.map(([line]) => String(line));
    expect(logs.some(line => line.includes("DailyBudgetCapExceeded") &&
      line.includes("\"service\":\"copilot\""))).toBe(true);
    expect((await consumeCopilotBudget(IST_DAY_MS)).allowed).toBe(true);

    vi.stubEnv("DAILY_REQUEST_CAP", "2000");
    vi.stubEnv("DAILY_TOKEN_CAP", "100");
    vi.spyOn(db, "send")
      .mockResolvedValueOnce({ Attributes: { requests: 1, tokens: 99 } } as never)
      .mockResolvedValueOnce({ Attributes: { requests: 1, tokens: 100 } } as never);
    expect((await consumeCopilotBudget(IST_DAY_MS)).allowed).toBe(true);
    const atTokenCap = await consumeCopilotBudget(IST_DAY_MS);
    expect(atTokenCap).toMatchObject({ allowed: false, reason: "cap", tokensUsed: 100, tokensCap: 100 });
    expect(vi.mocked(console.log).mock.calls
      .filter(([line]) => String(line).includes("DailyBudgetCapExceeded")).length).toBeGreaterThanOrEqual(2);
  });

  it("fails closed for optional AI/audio when DynamoDB is unavailable", async () => {
    vi.spyOn(db, "send").mockRejectedValue(failure("AccessDeniedException"));
    const decision = await consumeCopilotBudget(IST_DAY_MS);
    expect(decision).toMatchObject({ allowed: false, reason: "unavailable" });
    const logs = vi.mocked(console.log).mock.calls.map(([line]) => String(line));
    expect(logs.some(line => line.includes("CopilotBudgetUnavailable"))).toBe(true);
  });

  it("records Copilot tokens and audio cache metrics non-fatally", async () => {
    vi.stubEnv("TABLE_NAME", "");
    const skipped = vi.spyOn(db, "send");
    await recordCopilotTokens(120, IST_DAY_MS);
    await recordAudioMetric(true, IST_DAY_MS);
    expect(skipped).not.toHaveBeenCalled();
    skipped.mockRestore();

    vi.stubEnv("TABLE_NAME", "passshift");
    const send = vi.spyOn(db, "send")
      .mockResolvedValueOnce({} as never)
      .mockResolvedValueOnce({} as never)
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(failure("ProvisionedThroughputExceededException"))
      .mockRejectedValueOnce(failure("ProvisionedThroughputExceededException"));
    await recordCopilotTokens(120, IST_DAY_MS);
    const tokenCommand = send.mock.calls[0]![0] as UpdateCommand;
    expect(tokenCommand).toBeInstanceOf(UpdateCommand);
    expect(tokenCommand.input.Key).toEqual({ PK: "BUDGET#DAILY#2026-12-20", SK: "COUNTERS" });
    expect(tokenCommand.input.UpdateExpression).toContain("ADD tokens");
    expect(tokenCommand.input.ExpressionAttributeValues).toMatchObject({ ":tokens": 120 });

    await recordAudioMetric(true, IST_DAY_MS);
    const hitCommand = send.mock.calls[1]![0] as UpdateCommand;
    expect(hitCommand.input.Key).toEqual({ PK: "METRICS#AUDIO", SK: "CACHE" });
    expect(hitCommand.input.UpdateExpression).toContain("ADD audioRequests");
    expect(hitCommand.input.ExpressionAttributeValues).toMatchObject({ ":one": 1, ":hit": 1 });

    await recordAudioMetric(false, IST_DAY_MS);
    const missCommand = send.mock.calls[2]![0] as UpdateCommand;
    expect(missCommand.input.ExpressionAttributeValues).toMatchObject({ ":one": 1, ":hit": 0 });

    await expect(recordCopilotTokens(5, IST_DAY_MS)).resolves.toBeUndefined();
    await expect(recordAudioMetric(false, IST_DAY_MS)).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(5);

    // Zero/invalid token counts do not write.
    await recordCopilotTokens(0, IST_DAY_MS);
    await recordCopilotTokens(Number.NaN, IST_DAY_MS);
    expect(send).toHaveBeenCalledTimes(5);
  });

  it("skips Bedrock phrasing and Polly synthesis when the budget blocks the request", async () => {
    vi.stubEnv("ENABLE_COPILOT_AUDIO", "true");
    vi.stubEnv("BUCKET_NAME", "test-bucket");
    const dbSend = vi.spyOn(db, "send").mockRejectedValueOnce(failure("ServiceUnavailable"));
    const s3Send = vi.spyOn(s3, "send").mockRejectedValue(new Error("Unexpected audio access"));
    let phrased = false;
    const blocked = await processCopilotRequest({
      query: "Is 4x4 chains safe at South Portal?", language: "en", scenarioId: "FORECAST_WHIPSAW"
    }, {
      bedrockPhraser: async () => { phrased = true; return null; }
    });
    expect(blocked.ok).toBe(true);
    if (!blocked.ok) throw new Error("expected ok");
    expect(phrased).toBe(false);
    expect(blocked.response).toMatchObject({
      source: "DETERMINISTIC_FALLBACK", verified: true, audioUrl: null
    });
    expect(s3Send).not.toHaveBeenCalled();
    expect(dbSend.mock.calls[0]![0]).toBeInstanceOf(UpdateCommand);

    dbSend.mockResolvedValueOnce({ Attributes: { requests: 1, tokens: 0 } } as never);
    phrased = false;
    const allowed = await processCopilotRequest({
      query: "Is 4x4 chains safe at South Portal?", language: "en", scenarioId: "FORECAST_WHIPSAW"
    }, {
      synthesize: true,
      bedrockPhraser: async () => { phrased = true; return null; }
    });
    expect(allowed.ok).toBe(true);
    expect(phrased).toBe(true);
  });

  it("counts Bedrock usage once from totalTokens or input plus output", () => {
    expect(copilotResponseTokens({ totalTokens: 42, inputTokens: 10, outputTokens: 5 })).toBe(42);
    expect(copilotResponseTokens({ inputTokens: 10, outputTokens: 5 })).toBe(15);
    expect(copilotResponseTokens({ totalTokens: 0, inputTokens: 7, outputTokens: 3 })).toBe(10);
    expect(copilotResponseTokens(undefined)).toBe(0);
  });
});

describe("Polly kill switch and audio metrics", () => {
  const diff = computeSuite("REPLAY", {
    raw: structuredClone(replayRaw(3)), runTimeUtc: "2026-12-07T00:00:00Z"
  }).windows[0]!;
  const scriptText = buildDriverBrief(diff, "en");
  const cacheKey = audioKey(diff, "en", scriptText);

  it("throws KillSwitchError on a cache miss before calling Polly and records the miss", async () => {
    const list = vi.spyOn(s3, "send").mockResolvedValueOnce({ Contents: [] } as never);
    const dbSend = vi.spyOn(db, "send").mockResolvedValueOnce({} as never);
    const pending = audioBrief(diff, "en");
    await expect(pending).rejects.toBeInstanceOf(KillSwitchError);
    await expect(pending).rejects.toMatchObject({
      name: "KillSwitchError", message: "Polly speech is temporarily disabled."
    });
    expect(dbSend.mock.calls[0]![0]).toBeInstanceOf(UpdateCommand);
    expect((dbSend.mock.calls[0]![0] as UpdateCommand).input.ExpressionAttributeValues).toMatchObject({
      ":one": 1, ":hit": 0
    });
    expect(list).toHaveBeenCalled();
  });

  it("serves cached audio even while the Polly kill switch is disabled", async () => {
    vi.stubEnv("AWS_ACCESS_KEY_ID", "test");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test");
    vi.stubEnv("AWS_REGION", "ap-south-1");
    vi.stubEnv("AWS_EC2_METADATA_DISABLED", "true");
    const list = vi.spyOn(s3, "send").mockResolvedValueOnce({
      Contents: [{ Key: cacheKey }]
    } as never);
    const dbSend = vi.spyOn(db, "send").mockResolvedValueOnce({} as never);
    const result = await audioBrief(diff, "en");
    expect(result).toMatchObject({ cacheHit: true, s3Key: cacheKey, scriptText });
    expect(result.audioUrl).toMatch(/^https:\/\//);
    expect(list.mock.calls[0]![0].constructor.name).toBe("ListObjectsV2Command");
    expect((dbSend.mock.calls[0]![0] as UpdateCommand).input.ExpressionAttributeValues).toMatchObject({
      ":one": 1, ":hit": 1
    });
  });

  it("maps KillSwitchError to a 503 problem in the API handler", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T00:00:00Z"));
    vi.stubEnv("AWS_ACCESS_KEY_ID", "test");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test");
    vi.stubEnv("AWS_REGION", "ap-south-1");
    vi.stubEnv("AWS_EC2_METADATA_DISABLED", "true");
    const suite = computeSuite("LIVE", {
      raw: structuredClone(replayRaw(3)), runTimeUtc: "2026-12-07T00:00:00Z"
    }, [], "2026-12-10");
    const head = { ...suite, comparisonRuns: [{}, {}, {}], isStale: false };
    vi.spyOn(db, "send")
      .mockResolvedValueOnce({ Item: head } as never)
      .mockResolvedValueOnce({} as never);
    vi.spyOn(s3, "send").mockResolvedValueOnce({ Contents: [] } as never);
    const event = {
      routeKey: "GET /v1/brief/audio",
      queryStringParameters: { mode: "LIVE", lang: "en" },
      requestContext: { requestId: "audio-kill-switch", http: { sourceIp: "198.51.100.8" } },
      body: "", isBase64Encoded: false
    } as unknown as APIGatewayProxyEventV2;
    const result = await handler(event);
    expect(result.statusCode).toBe(503);
    expect(JSON.parse(result.body)).toEqual({ error: "Polly speech is temporarily disabled." });
  });
});
