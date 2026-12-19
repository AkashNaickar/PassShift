import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { GetParametersCommand, SSMClient } from "@aws-sdk/client-ssm";
import {
  KILL_SWITCH_KEYS, estimateIdleCost,
  type SystemHealth
} from "@passshift/shared";
import { db, latest, table } from "./dynamo";

export const ssm = new SSMClient({});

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

export async function getSystemHealth(options: { nowMs?: number } = {}): Promise<SystemHealth> {
  const nowMs = options.nowMs ?? Date.now();
  const degradedReasons: string[] = [];
  const prefix = process.env.SSM_PARAM_PREFIX ?? "/passshift/prod/";
  const killSwitches: Record<string, boolean> = {};

  try {
    const names = KILL_SWITCH_KEYS.map(key => prefix + key);
    const result = await ssm.send(new GetParametersCommand({ Names: names, WithDecryption: false }));
    const values = new Map((result.Parameters ?? []).map(parameter => [parameter.Name ?? "", parameter.Value ?? ""]));
    for (const key of KILL_SWITCH_KEYS) {
      const raw = values.get(prefix + key);
      killSwitches[key] = raw === undefined ? process.env[key] !== "false" : raw !== "false";
    }
    if (result.InvalidParameters?.length) degradedReasons.push("ssm_parameters_missing");
  } catch {
    degradedReasons.push("ssm_unavailable");
    for (const key of KILL_SWITCH_KEYS) killSwitches[key] = process.env[key] !== "false";
  }

  let cache: SystemHealth["cache"] = { audioRequests: 0, cacheHits: 0, cacheHitRatio: null };
  const requestsCap = boundedInt(process.env.DAILY_REQUEST_CAP, 2000);
  const tokensCap = boundedInt(process.env.DAILY_TOKEN_CAP, 50000);
  let budget: SystemHealth["budget"] = { requestsUsed: 0, requestsCap, tokensUsed: 0, tokensCap, remainingPct: 100 };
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
        remainingPct: Math.max(0, Math.min(100, Math.round((1 - requestsUsed / Math.max(1, requestsCap)) * 100)))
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

  return {
    source: "AWS",
    degraded: degradedReasons.length > 0,
    degradedReasons: [...new Set(degradedReasons)],
    generatedAtUtc: new Date(nowMs).toISOString(),
    killSwitches, cache, budget, lastIngest,
    idleCostEstimate: estimateIdleCost()
  };
}
