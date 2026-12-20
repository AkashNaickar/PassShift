import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { CloudWatchClient, DescribeAlarmsCommand } from "@aws-sdk/client-cloudwatch";
import { GetParametersCommand, SSMClient } from "@aws-sdk/client-ssm";
import {
  KILL_SWITCH_KEYS, estimateIdleCost, remainingBudgetPct,
  type SystemHealth
} from "@passshift/shared";
import { db, latest, table } from "./dynamo";

export const ssm = new SSMClient({});
export const cloudwatch = new CloudWatchClient({});

export const CLOUDWATCH_ALARM_PREFIX = "passshift";

export interface CloudWatchAlarmSummary {
  name: string;
  state: string;
  metric: string | null;
}

export interface CloudWatchAlarmsHealth {
  available: boolean;
  okCount: number;
  alarmCount: number;
  totalCount: number;
  list: CloudWatchAlarmSummary[];
}

export type SystemHealthResponse = SystemHealth & {
  cloudwatchAlarms: CloudWatchAlarmsHealth;
  xrayTraceId: string | null;
};

function unavailableAlarms(): CloudWatchAlarmsHealth {
  return { available: false, okCount: 0, alarmCount: 0, totalCount: 0, list: [] };
}

/** Parse Root from Lambda's _X_AMZN_TRACE_ID header, e.g. Root=1-...;Parent=...;Sampled=1. */
export function extractXrayTraceRoot(header = process.env._X_AMZN_TRACE_ID ?? "") {
  if (!header) return null;
  const match = /(?:^|;)\s*Root=([^;\s]+)/.exec(header);
  return match?.[1] ?? null;
}

async function describeAlarms(names?: string[]): Promise<CloudWatchAlarmsHealth> {
  const list: CloudWatchAlarmSummary[] = [];
  let nextToken: string | undefined;
  let pages = 0;
  try {
    do {
      const result = await cloudwatch.send(new DescribeAlarmsCommand({
        ...(names ? { AlarmNames: names } : { AlarmNamePrefix: CLOUDWATCH_ALARM_PREFIX }),
        MaxRecords: 100,
        ...(nextToken ? { NextToken: nextToken } : {})
      }));
      for (const alarm of result.MetricAlarms ?? []) {
        list.push({
          name: alarm.AlarmName ?? "unknown",
          state: alarm.StateValue ?? "INSUFFICIENT_DATA",
          metric: alarm.MetricName ?? null
        });
      }
      for (const alarm of result.CompositeAlarms ?? []) {
        list.push({
          name: alarm.AlarmName ?? "unknown",
          state: alarm.StateValue ?? "INSUFFICIENT_DATA",
          metric: null
        });
      }
      nextToken = result.NextToken;
      pages += 1;
    } while (nextToken && pages < 20);
  } catch (error) {
    console.warn(JSON.stringify({ event: "alarm_read_failed", error: error instanceof Error ? error.name : "unknown" }));
    return unavailableAlarms();
  }
  list.sort((a, b) => a.name.localeCompare(b.name));
  return {
    available: true,
    okCount: list.filter(alarm => alarm.state === "OK").length,
    alarmCount: list.filter(alarm => alarm.state === "ALARM").length,
    totalCount: list.length,
    list
  };
}

function istDay(nowMs: number) {
  return new Date(nowMs + 330 * 60_000).toISOString().slice(0, 10);
}

/** Public health payload keeps ARN shape/length but masks the 12-digit AWS account id. */
export function maskAwsAccountId(arn: string) {
  return arn.replace(/^(arn:[^:]+:[^:]+:[^:]*:)\d{12}(:)/, "$1xxxxxxxxxxxx$2");
}

function boundedInt(value: unknown, fallback: number) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

export async function getSystemHealth(options: { nowMs?: number } = {}): Promise<SystemHealthResponse> {
  const nowMs = options.nowMs ?? Date.now();
  const degradedReasons: string[] = [];
  const prefix = process.env.SSM_PARAM_PREFIX ?? "/passshift/prod/";
  const killSwitches: Record<string, boolean> = {};
  let alarmTelemetry: Promise<CloudWatchAlarmsHealth>;
  const xrayTraceId = extractXrayTraceRoot();

  try {
    const inventory = prefix + "ALARM_NAMES";
    const names = [...KILL_SWITCH_KEYS.map(key => prefix + key), inventory];
    const result = await ssm.send(new GetParametersCommand({ Names: names, WithDecryption: false }));
    const values = new Map((result.Parameters ?? []).map(parameter => [parameter.Name ?? "", parameter.Value ?? ""]));
    const alarmNames = values.get(inventory)?.split(",").filter(name => name.startsWith("passshift-"));
    alarmTelemetry = describeAlarms(alarmNames?.length ? alarmNames : undefined);
    for (const key of KILL_SWITCH_KEYS) {
      const raw = values.get(prefix + key);
      killSwitches[key] = raw === undefined ? process.env[key] !== "false" : raw !== "false";
    }
    if (result.InvalidParameters?.length) degradedReasons.push("ssm_parameters_missing");
  } catch {
    alarmTelemetry = describeAlarms();
    degradedReasons.push("ssm_unavailable");
    for (const key of KILL_SWITCH_KEYS) killSwitches[key] = process.env[key] !== "false";
  }

  let cache: SystemHealth["cache"] = { audioRequests: 0, cacheHits: 0, cacheHitRatio: null };
  const requestsCap = boundedInt(process.env.DAILY_REQUEST_CAP, 2000);
  const tokensCap = boundedInt(process.env.DAILY_TOKEN_CAP, 50000);
  let budget: SystemHealth["budget"] = { requestsUsed: 0, requestsCap, tokensUsed: 0, tokensCap, remainingPct: requestsCap && tokensCap ? 100 : 0 };
  try {
    const [budgetResult, cacheResult] = await Promise.all([
      db.send(new GetCommand({ TableName: table(), Key: { PK: `BUDGET#DAILY#${istDay(nowMs)}`, SK: "COUNTERS" }, ConsistentRead: true })),
      db.send(new GetCommand({ TableName: table(), Key: { PK: "METRICS#AUDIO", SK: "CACHE" }, ConsistentRead: true }))
    ]);
    if (budgetResult.Item) {
      const requestsUsed = boundedInt(budgetResult.Item.requests, 0);
      const tokensUsed = boundedInt(budgetResult.Item.tokens, 0);
      budget = {
        requestsUsed, requestsCap, tokensUsed, tokensCap,
        remainingPct: remainingBudgetPct({ requestsUsed, requestsCap, tokensUsed, tokensCap })
      };
    }
    if (cacheResult.Item) {
      const audioRequests = boundedInt(cacheResult.Item.audioRequests, 0);
      const cacheHits = Math.min(audioRequests, boundedInt(cacheResult.Item.cacheHits, 0));
      cache = {
        audioRequests, cacheHits,
        cacheHitRatio: audioRequests > 0 ? Number((cacheHits / audioRequests).toFixed(3)) : null
      };
    }
  } catch {
    degradedReasons.push("dynamodb_counters_unavailable");
  }

  let lastIngest: SystemHealth["lastIngest"] = null;
  try {
    const head = await latest("LIVE");
    if (head) {
      lastIngest = {
        executionArn: maskAwsAccountId(head.executionArn), status: head.isStale ? "STALE_LKG" : "SUCCEEDED",
        runTimeUtc: head.runTimeUtc, publishedAtUtc: head.publishedAtUtc
      };
    }
  } catch {
    degradedReasons.push("latest_ingest_unavailable");
  }

  const cloudwatchAlarms = await alarmTelemetry;
  if (!cloudwatchAlarms.available) degradedReasons.push("cloudwatch_unavailable");

  return {
    source: "AWS",
    degraded: degradedReasons.length > 0,
    degradedReasons: [...new Set(degradedReasons)],
    generatedAtUtc: new Date(nowMs).toISOString(),
    killSwitches, cache, budget, lastIngest,
    cloudwatchAlarms,
    xrayTraceId,
    idleCostEstimate: estimateIdleCost()
  };
}
