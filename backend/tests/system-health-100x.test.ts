import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { KILL_SWITCH_KEYS, buildDegradedSystemHealth, estimateIdleCost } from "@passshift/shared";
import { db } from "../src/lib/dynamo";
import { ssm, getSystemHealth, maskAwsAccountId } from "../src/lib/systemHealth";
import { route } from "../src/handlers/api";

const failure = (name: string) => Object.assign(new Error(name), { name });
const head = {
  runTimeUtc: "2026-12-19T00:00:00Z", executionArn: "arn:aws:states:ap-south-1:000000000000:execution:passshift:live-1",
  publishedAtUtc: "2026-12-19T00:00:30Z", isStale: false, comparisonRuns: [{}, {}, {}]
};

beforeEach(() => {
  vi.stubEnv("TABLE_NAME", "passshift");
  vi.stubEnv("SSM_PARAM_PREFIX", "/passshift/prod/");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("FinOps idle cost estimate", () => {
  it("returns a deterministic, auditable planning estimate", () => {
    const first = estimateIdleCost();
    expect(first).toEqual(estimateIdleCost());
    expect(first.currency).toBe("USD");
    expect(first.items).toHaveLength(7);
    expect(first.monthlyTotal).toBe(0.34);
    expect(first.items.reduce((sum, item) => sum + item.monthlyUsd, 0)).toBeCloseTo(first.monthlyTotal, 5);
    expect(first.note).toContain("not an AWS bill");
  });

  it("builds a graceful degraded status with all kill switches visible", () => {
    const degraded = buildDegradedSystemHealth(Date.parse("2026-12-19T10:00:00Z"), "backend_unavailable");
    expect(degraded).toMatchObject({ degraded: true, degradedReasons: ["backend_unavailable"], cache: { cacheHitRatio: null } });
    expect(Object.keys(degraded.killSwitches)).toEqual([...KILL_SWITCH_KEYS]);
    expect(degraded.idleCostEstimate.monthlyTotal).toBe(0.34);
  });
});

describe("GET /api/system-health backend", () => {
  it("aggregates SSM kill switches, cache ratio, budget, last ingest and cost estimate", async () => {
    const ssmSend = vi.spyOn(ssm, "send").mockResolvedValue({
      Parameters: [
        { Name: "/passshift/prod/ENABLE_BEDROCK", Value: "true" },
        { Name: "/passshift/prod/ENABLE_POLLY", Value: "false" },
        { Name: "/passshift/prod/ENABLE_HAZARD_WRITES", Value: "true" }
      ]
    } as never);
    const dbSend = vi.spyOn(db, "send")
      .mockResolvedValueOnce({ Item: { requests: 250, tokens: 1200 } } as never)
      .mockResolvedValueOnce({ Item: { audioRequests: 100, cacheHits: 82 } } as never)
      .mockResolvedValueOnce({ Item: head } as never);
    const health = await getSystemHealth({ nowMs: Date.parse("2026-12-19T09:00:00Z") });
    expect(health).toMatchObject({
      source: "AWS", degraded: false, degradedReasons: [],
      killSwitches: { ENABLE_BEDROCK: true, ENABLE_POLLY: false, ENABLE_HAZARD_WRITES: true },
      cache: { audioRequests: 100, cacheHits: 82, cacheHitRatio: 0.82 },
      budget: { requestsUsed: 250, requestsCap: 2000, tokensUsed: 1200, remainingPct: 88 },
      lastIngest: {
        executionArn: head.executionArn.replace(":000000000000:", ":xxxxxxxxxxxx:"),
        status: "SUCCEEDED", runTimeUtc: head.runTimeUtc
      }
    });
    expect(maskAwsAccountId(head.executionArn)).toBe(
      "arn:aws:states:ap-south-1:xxxxxxxxxxxx:execution:passshift:live-1"
    );
    expect(maskAwsAccountId("not-an-arn")).toBe("not-an-arn");
    expect(health.idleCostEstimate.monthlyTotal).toBe(0.34);
    expect(ssmSend).toHaveBeenCalledOnce();
    expect(dbSend.mock.calls[0]![0]).toBeInstanceOf(GetCommand);
    expect((dbSend.mock.calls[0]![0] as GetCommand).input.Key?.PK).toMatch(/^BUDGET#DAILY#2026-12-19$/);
  });

  it("degrades gracefully when SSM and DynamoDB are unavailable", async () => {
    vi.spyOn(ssm, "send").mockRejectedValue(failure("AccessDeniedException"));
    vi.spyOn(db, "send").mockRejectedValue(failure("ServiceUnavailable"));
    const health = await getSystemHealth({ nowMs: Date.parse("2026-12-19T09:00:00Z") });
    expect(health.degraded).toBe(true);
    expect(health.degradedReasons).toEqual(expect.arrayContaining([
      "ssm_unavailable", "dynamodb_counters_unavailable", "latest_ingest_unavailable"
    ]));
    expect(health.killSwitches).toEqual({ ENABLE_BEDROCK: true, ENABLE_POLLY: true, ENABLE_HAZARD_WRITES: true });
    expect(health.idleCostEstimate.monthlyTotal).toBe(0.34);
  });

  it("returns HTTP 200 JSON from the API route even in degraded mode", async () => {
    vi.spyOn(ssm, "send").mockResolvedValue({ Parameters: [], InvalidParameters: ["/passshift/prod/ENABLE_POLLY"] } as never);
    vi.spyOn(db, "send").mockResolvedValue({} as never);
    const result = await route("GET /api/system-health", {}, "");
    expect(result.statusCode).toBe(200);
    const data = JSON.parse(result.body);
    expect(data).toMatchObject({ source: "AWS", degraded: true, idleCostEstimate: { monthlyTotal: 0.34 } });
    expect(data.degradedReasons).toContain("ssm_parameters_missing");
    expect(data.killSwitches).toEqual({ ENABLE_BEDROCK: true, ENABLE_POLLY: true, ENABLE_HAZARD_WRITES: true });
    expect(data.cache.cacheHitRatio).toBeNull();
  });
});
