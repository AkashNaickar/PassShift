import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { db, table } from "./dynamo";
import { emitMetric, log } from "./logger";

export interface CopilotBudgetDecision {
  allowed: boolean;
  reason: "ok" | "cap" | "unavailable" | "unconfigured";
  requestsUsed: number;
  tokensUsed: number;
  requestsCap: number;
  tokensCap: number;
}

function istDay(nowMs: number) {
  return new Date(nowMs + 330 * 60_000).toISOString().slice(0, 10);
}

function boundedInt(value: unknown, fallback: number) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

function nonNegativeInt(value: unknown) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 0;
}

export function dailyBudgetKey(nowMs = Date.now()) {
  return { PK: `BUDGET#DAILY#${istDay(nowMs)}`, SK: "COUNTERS" };
}

/**
 * Atomically increments today's (IST) Copilot request counter and checks both caps.
 * Without TABLE_NAME (unit tests/local) it is a fast no-op that allows the request.
 * DynamoDB failures fail closed for optional paid AI/audio paths instead of risking spend.
 */
export async function consumeCopilotBudget(nowMs = Date.now()): Promise<CopilotBudgetDecision> {
  const requestsCap = boundedInt(process.env.DAILY_REQUEST_CAP, 2000);
  const tokensCap = boundedInt(process.env.DAILY_TOKEN_CAP, 50000);
  if (!process.env.TABLE_NAME) {
    return {
      allowed: true, reason: "unconfigured",
      requestsUsed: 0, tokensUsed: 0, requestsCap, tokensCap
    };
  }
  const seconds = Math.floor(nowMs / 1000);
  try {
    const result = await db.send(new UpdateCommand({
      TableName: table(),
      Key: dailyBudgetKey(nowMs),
      UpdateExpression: "SET expiresAt = :expiresAt, updatedAt = :now ADD requests :one",
      ExpressionAttributeValues: {
        ":expiresAt": seconds + 2 * 24 * 60 * 60,
        ":now": seconds,
        ":one": 1
      },
      ReturnValues: "ALL_NEW"
    }));
    const attributes = (result.Attributes ?? {}) as Record<string, unknown>;
    const requestsUsed = nonNegativeInt(attributes.requests);
    const tokensUsed = nonNegativeInt(attributes.tokens);
    const allowed = requestsUsed <= requestsCap && tokensUsed < tokensCap;
    if (!allowed) {
      emitMetric("DailyBudgetCapExceeded", 1, "Count", { service: "copilot" });
      log("COPILOT_BUDGET_CAP", {
        correlationId: "budget", mode: null, runTimeUtc: null,
        invariantResult: "CAP", durationMs: 0
      }, { requestsUsed, requestsCap, tokensUsed, tokensCap });
    }
    return {
      allowed, reason: allowed ? "ok" : "cap",
      requestsUsed, tokensUsed, requestsCap, tokensCap
    };
  } catch (error) {
    emitMetric("CopilotBudgetUnavailable", 1, "Count", { service: "copilot" });
    log("COPILOT_BUDGET_UNAVAILABLE", {
      correlationId: "budget", mode: null, runTimeUtc: null,
      invariantResult: error instanceof Error ? error.name : "ERROR", durationMs: 0
    }, { requestsCap, tokensCap });
    return {
      allowed: false, reason: "unavailable",
      requestsUsed: 0, tokensUsed: 0, requestsCap, tokensCap
    };
  }
}

/** Adds token usage from a verified Bedrock Converse call to today's counter. Non-fatal. */
export async function recordCopilotTokens(tokens: number, nowMs = Date.now()): Promise<void> {
  if (!process.env.TABLE_NAME || !Number.isFinite(tokens) || tokens <= 0) return;
  try {
    const seconds = Math.floor(nowMs / 1000);
    await db.send(new UpdateCommand({
      TableName: table(),
      Key: dailyBudgetKey(nowMs),
      UpdateExpression: "SET expiresAt = :expiresAt ADD tokens :tokens",
      ExpressionAttributeValues: {
        ":expiresAt": seconds + 2 * 24 * 60 * 60,
        ":tokens": Math.round(tokens)
      }
    }));
  } catch (error) {
    log("COPILOT_TOKEN_ACCOUNTING_FAILED", {
      correlationId: "budget", mode: null, runTimeUtc: null,
      invariantResult: error instanceof Error ? error.name : "ERROR", durationMs: 0
    }, { tokens });
  }
}

/** Records audio cache hit/miss counters read by /api/system-health. Non-fatal. */
export async function recordAudioMetric(cacheHit: boolean, nowMs = Date.now()): Promise<void> {
  if (!process.env.TABLE_NAME) return;
  try {
    await db.send(new UpdateCommand({
      TableName: table(),
      Key: { PK: "METRICS#AUDIO", SK: "CACHE" },
      UpdateExpression: "SET updatedAt = :now ADD audioRequests :one, cacheHits :hit",
      ExpressionAttributeValues: {
        ":now": Math.floor(nowMs / 1000),
        ":one": 1,
        ":hit": cacheHit ? 1 : 0
      }
    }));
  } catch (error) {
    log("AUDIO_METRIC_FAILED", {
      correlationId: "audio", mode: null, runTimeUtc: null,
      invariantResult: error instanceof Error ? error.name : "ERROR", durationMs: 0
    }, { cacheHit });
  }
}
