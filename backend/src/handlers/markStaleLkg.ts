import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { crossingDates, istDate, staleMetadata, type Failure } from "@passshift/shared";
import { db, latestKey, table } from "../lib/dynamo";
import { traced, type Workflow } from "../lib/logger";

const reasons: Record<string, Failure> = {
  UpstreamRateLimitError: "429", UpstreamTimeoutError: "TIMEOUT", UpstreamServerError: "5XX",
  UpstreamNetworkError: "NETWORK", InvalidForecastError: "INVALID_DATA", "States.Timeout": "TIMEOUT",
  "Sandbox.Timedout": "TIMEOUT"
};

export const handler = traced("MARK_STALE_LKG", async (input: Workflow & { failure: { Error: string; Cause?: string } }) => {
  const { mode } = input.request;
  const error = input.failure.Error;
  if (error === "InvalidForecastError" && input.failure.Cause) {
    let message: unknown;
    try { message = JSON.parse(input.failure.Cause).errorMessage; } catch { /* Unstructured cause. */ }
    if (typeof message === "string" && /^quarantine\/[0-9T:.Z-]+-[a-f0-9]{64}\.json$/.test(message))
      return { status:"LKG_PRESERVED", mode, precedingOutcome:"QUARANTINED_SCHEMA_DRIFT", quarantineKey:message };
  }
  const metadata = staleMetadata(reasons[error] ?? "NETWORK", new Date(input.startedAt).toISOString());
  const mark = async (date?:string) => {
    try {
      const result = await db.send(new UpdateCommand({
        TableName: table(), Key: latestKey(mode, input.request.replayId,date),
        ConditionExpression: "attribute_exists(PK) AND (attribute_not_exists(lastAttemptUtc) OR lastAttemptUtc <= :attempt)",
        UpdateExpression: "SET isStale = :yes, staleReason = :reason, lastAttemptUtc = :attempt, lastErrorCode = :error",
        ExpressionAttributeValues: { ":yes": true, ":reason": metadata.staleReason,
          ":attempt": metadata.lastAttemptUtc, ":error": error },
        ReturnValues: "ALL_NEW", ReturnValuesOnConditionCheckFailure: "ALL_OLD"
      }));
      return { status: "STALE_LKG", mode, reason: metadata.staleReason,
        runTimeUtc: String(result.Attributes?.runTimeUtc), signal: result.Attributes?.signal };
    } catch (e) {
      if (!(e instanceof Error && e.name === "ConditionalCheckFailedException")) throw e;
      return { status: "Item" in e && e.Item ? "SUPERSEDED" : "UNAVAILABLE", mode, reason: metadata.staleReason };
    }
  };
  const dates = mode === "LIVE" ? crossingDates(istDate(Date.parse(input.startedAt))) : [];
  const [canonical] = await Promise.all([mark(),...dates.map(mark)]);
  return canonical!;
});
