import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DescribeAlarmsCommand } from "@aws-sdk/client-cloudwatch";
import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { KILL_SWITCH_KEYS, buildDegradedSystemHealth, estimateIdleCost } from "@passshift/shared";
import { db } from "../src/lib/dynamo";
import { cloudwatch, ssm, extractXrayTraceRoot, getSystemHealth, maskAwsAccountId } from "../src/lib/systemHealth";
import { route } from "../src/handlers/api";

const failure = (name: string) => Object.assign(new Error(name), { name });
const head = {
  runTimeUtc: "2026-12-19T00:00:00Z", executionArn: "arn:aws:states:ap-south-1:000000000000:execution:passshift:live-1",
  publishedAtUtc: "2026-12-19T00:00:30Z", isStale: false, comparisonRuns: [{}, {}, {}]
};

beforeEach(() => {
  vi.stubEnv("TABLE_NAME", "passshift");
  vi.stubEnv("SSM_PARAM_PREFIX", "/passshift/prod/");
  vi.stubEnv("_X_AMZN_TRACE_ID", "");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(cloudwatch, "send").mockResolvedValue({ MetricAlarms: [], CompositeAlarms: [] } as never);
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
        { Name: "/passshift/prod/ALARM_NAMES", Value: "passshift-api,passshift-ingest" },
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
    expect(cloudwatch.send).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({ AlarmNames: ["passshift-api", "passshift-ingest"] })
    }));
    expect(dbSend.mock.calls[0]![0]).toBeInstanceOf(GetCommand);
    expect((dbSend.mock.calls[0]![0] as GetCommand).input.Key?.PK).toMatch(/^BUDGET#DAILY#2026-12-19$/);
  });

  it("reports zero remaining budget when tokens exceed the daily cap", async () => {
    vi.spyOn(ssm, "send").mockResolvedValue({
      Parameters: [
        { Name: "/passshift/prod/ENABLE_BEDROCK", Value: "true" },
        { Name: "/passshift/prod/ENABLE_POLLY", Value: "true" },
        { Name: "/passshift/prod/ENABLE_HAZARD_WRITES", Value: "true" }
      ]
    } as never);
    vi.spyOn(db, "send")
      .mockResolvedValueOnce({ Item: { requests: 51, tokens: 56689 } } as never)
      .mockResolvedValueOnce({ Item: { audioRequests: 100, cacheHits: 82 } } as never)
      .mockResolvedValueOnce({ Item: head } as never);
    const health = await getSystemHealth({ nowMs: Date.parse("2026-12-19T09:00:00Z") });
    expect(health.budget).toMatchObject({
      requestsUsed: 51, requestsCap: 2000, tokensUsed: 56689, tokensCap: 50000, remainingPct: 0
    });
  });

  it("reads live CloudWatch alarms under the passshift prefix and parses the X-Ray Root", async () => {
    vi.stubEnv("_X_AMZN_TRACE_ID", "Root=1-67891233-abcdef012345678912345678;Parent=53995c3f42cd8ad8;Sampled=1");
    vi.spyOn(ssm, "send").mockResolvedValue({ Parameters: [] } as never);
    vi.spyOn(db, "send").mockResolvedValue({} as never);
    const cwSend = vi.spyOn(cloudwatch, "send");
    cwSend.mockReset();
    cwSend
      .mockResolvedValueOnce({
        MetricAlarms: [
          { AlarmName: "passshift-Api5xxAlarm-ABC", StateValue: "OK", MetricName: "5xx" },
          { AlarmName: "passshift-DailyBudgetCapAlarm-ABC", StateValue: "ALARM", MetricName: "DailyBudgetCapExceeded" }
        ],
        NextToken: "page-2"
      } as never)
      .mockResolvedValueOnce({
        MetricAlarms: [{ AlarmName: "passshift-LambdaErrorsAlarm-ABC", StateValue: "INSUFFICIENT_DATA", MetricName: "Errors" }],
        CompositeAlarms: [{ AlarmName: "passshift-CompositeAlarm-ABC", StateValue: "OK" }]
      } as never);

    const health = await getSystemHealth({ nowMs: Date.parse("2026-12-19T09:00:00Z") });
    expect(health.degraded).toBe(false);
    expect(health.degradedReasons).toEqual([]);
    expect(health.xrayTraceId).toBe("1-67891233-abcdef012345678912345678");
    expect(health.cloudwatchAlarms).toEqual({
      available: true, okCount: 2, alarmCount: 1, totalCount: 4,
      list: [
        { name: "passshift-Api5xxAlarm-ABC", state: "OK", metric: "5xx" },
        { name: "passshift-CompositeAlarm-ABC", state: "OK", metric: null },
        { name: "passshift-DailyBudgetCapAlarm-ABC", state: "ALARM", metric: "DailyBudgetCapExceeded" },
        { name: "passshift-LambdaErrorsAlarm-ABC", state: "INSUFFICIENT_DATA", metric: "Errors" }
      ]
    });
    expect(cwSend).toHaveBeenCalledTimes(2);
    expect(cwSend.mock.calls[0]![0]).toBeInstanceOf(DescribeAlarmsCommand);
    expect((cwSend.mock.calls[0]![0] as DescribeAlarmsCommand).input).toMatchObject({ AlarmNamePrefix: "passshift", MaxRecords: 100 });
    expect((cwSend.mock.calls[1]![0] as DescribeAlarmsCommand).input.NextToken).toBe("page-2");
  });

  it("reports CloudWatch alarms and X-Ray trace as unavailable without fabricating data", async () => {
    vi.spyOn(ssm, "send").mockResolvedValue({ Parameters: [] } as never);
    vi.spyOn(db, "send").mockResolvedValue({} as never);
    const cwSend = vi.spyOn(cloudwatch, "send");
    cwSend.mockReset();
    cwSend.mockRejectedValue(failure("AccessDeniedException"));

    const health = await getSystemHealth({ nowMs: Date.parse("2026-12-19T09:00:00Z") });
    expect(health.degraded).toBe(true);
    expect(health.degradedReasons).toContain("cloudwatch_unavailable");
    expect(health.cloudwatchAlarms).toEqual({ available: false, okCount: 0, alarmCount: 0, totalCount: 0, list: [] });
    expect(health.xrayTraceId).toBeNull();
    expect(extractXrayTraceRoot("Sampled=0;Root=1-abc-def")).toBe("1-abc-def");
    expect(extractXrayTraceRoot("Parent=123;Sampled=1")).toBeNull();
    expect(extractXrayTraceRoot()).toBeNull();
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
    expect(health.cloudwatchAlarms.available).toBe(true);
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
