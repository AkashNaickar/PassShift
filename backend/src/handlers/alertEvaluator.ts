import { PublishCommand } from "@aws-sdk/client-sns";
import { QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import type { DynamoDBRecord, DynamoDBStreamHandler } from "aws-lambda";
import { ReplayId, canPlan, partition, windows, type CorridorDiff } from "@passshift/shared";
import { db, latestKey, table, type Published } from "../lib/dynamo";
import { env, log } from "../lib/logger";
import { sns, watchPartition, type Watch } from "../lib/watches";

type Head = Published & {PK:string;SK:string};

export function flip(before:CorridorDiff, after:CorridorDiff) {
  if (before.signal === "GO" && (after.signal === "CAUTION" || after.signal === "HOLD"))
    return "SIGNAL_DOWNGRADE";
  if ([2,3].some(i => Math.round(after.checkpoints[i]!.snowfallCm * 100) -
      Math.round(before.checkpoints[i]!.snowfallCm * 100) >= 200)) return "PORTAL_SNOW_INCREASE";
  return undefined;
}

export async function evaluate(before:Head, after:Head, now = Date.now()) {
  if (after.SK !== "LATEST" || after.isStale ||
      before.runTimeUtc >= after.runTimeUtc || before.windowDate !== after.windowDate) return;
  const date = after.targetDate ?? after.windowDate;
  const replayId = after.mode === "REPLAY" ? after.PK.split("#").at(-1) : undefined;
  if (after.mode === "LIVE" ? after.PK !== latestKey("LIVE",undefined,date).PK :
      after.mode !== "REPLAY" || !ReplayId.safeParse(replayId).success || after.PK !== partition("REPLAY",replayId)) return;
  const triggers = after.windows.map((window,index) =>
    before.windows[index] && (after.mode === "REPLAY" || canPlan(window,now)) ?
      flip(before.windows[index]!,window) : undefined);
  if (triggers.every(value => !value)) return;
  const seconds = Math.floor(now / 1000);
  let cursor: Record<string,unknown> | undefined;
  do {
    const page = await db.send(new QueryCommand({
      TableName:table(), KeyConditionExpression:"PK = :pk AND begins_with(SK,:scope)",
      ExpressionAttributeValues:{":pk":watchPartition(after.mode,date),":scope":(replayId ?? "LIVE") + "#"},
      ExclusiveStartKey:cursor, ConsistentRead:true
    }));
    for (const watch of (page.Items ?? []) as Watch[]) {
      const reason = triggers[watch.slot];
      if (!reason || watch.expiresAt <= seconds || (after.mode !== "LIVE" && watch.channel !== "test")) continue;
      try {
        await db.send(new UpdateCommand({
          TableName:table(), Key:{PK:watch.PK,SK:watch.SK},
          ConditionExpression:"expiresAt > :now AND (attribute_not_exists(alertedRunId) OR alertedRunId < :run)",
          UpdateExpression:"SET alertedRunId = :run",
          ExpressionAttributeValues:{":now":seconds,":run":after.runTimeUtc}
        }));
      } catch (error) {
        if (error instanceof Error && error.name === "ConditionalCheckFailedException") continue;
        throw error;
      }
      const trace = { correlationId:after.executionArn,mode:after.mode,runTimeUtc:after.runTimeUtc,durationMs:0 };
      const fields = {date,window:windows[watch.slot]!.id,reason,signal:after.windows[watch.slot]!.signal};
      if (watch.channel === "test") {
        log("ALERT_TEST_SINK",{...trace,invariantResult:"CAPTURED"},fields);
        continue;
      }
      try {
        await sns.send(new PublishCommand({
          TopicArn:env("WATCH_TOPIC_ARN"),
          Subject:"PassShift pre-departure update",
          Message:`PassShift updated its forecast for ${date}, ${windows[watch.slot]!.time} IST. ` +
            `Current signal: ${fields.signal}. Check the updated forecast while parked with signal before departure.`,
          MessageAttributes:{recipient:{DataType:"String",StringValue:watch.recipient}}
        }));
        log("WATCH_ALERT",{...trace,invariantResult:"SNS_ACCEPTED"},fields);
      } catch {
        // A lost SNS response can follow successful acceptance. Keep the lock to avoid a duplicate.
        log("WATCH_ALERT",{...trace,invariantResult:"SNS_UNCONFIRMED"},fields);
      }
    }
    cursor = page.LastEvaluatedKey;
  } while (cursor);
}

function image(raw:DynamoDBRecord["dynamodb"], key:"OldImage"|"NewImage") {
  return raw?.[key] && unmarshall(raw[key] as Parameters<typeof unmarshall>[0]) as Head;
}

export const handler:DynamoDBStreamHandler = async event => {
  for (const record of event.Records) {
    const before = image(record.dynamodb,"OldImage");
    const after = image(record.dynamodb,"NewImage");
    if (record.eventName !== "MODIFY" || !before || !after) continue;
    try {
      await evaluate(before,after);
    } catch (error) {
      const itemIdentifier = record.dynamodb?.SequenceNumber;
      if (!itemIdentifier) throw error;
      return {batchItemFailures:[{itemIdentifier}]};
    }
  }
  return {batchItemFailures:[]};
};
