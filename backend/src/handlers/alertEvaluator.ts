import { PublishCommand } from "@aws-sdk/client-sns";
import { QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import type { DynamoDBRecord, DynamoDBStreamHandler } from "aws-lambda";
import { ReplayId, canPlan, evaluateCorridorForVehicle, partition, windows,
  type CorridorDiff, type VehicleProfile } from "@passshift/shared";
import { db, latestKey, table, type Published } from "../lib/dynamo";
import { env, log } from "../lib/logger";
import { sns, watchPartition,
  type AlertReceipt, type Watch, type WatchDirection, type WatchLeg } from "../lib/watches";

type Head = Published & {PK:string;SK:string};

export function flip(before:CorridorDiff, after:CorridorDiff, vehicle:VehicleProfile = "2WD") {
  const beforeSignal = evaluateCorridorForVehicle(before, vehicle).signal;
  const afterSignal = evaluateCorridorForVehicle(after, vehicle).signal;
  if (beforeSignal === "GO" && (afterSignal === "CAUTION" || afterSignal === "HOLD"))
    return "SIGNAL_DOWNGRADE";
  if (beforeSignal === "CAUTION" && afterSignal === "HOLD")
    return "SIGNAL_DOWNGRADE";
  if ([2,3].some(i => Math.round(after.checkpoints[i]!.snowfallCm * 100) -
      Math.round(before.checkpoints[i]!.snowfallCm * 100) >= 200)) return "PORTAL_SNOW_INCREASE";
  return undefined;
}

function laterGo(after:Head, date:string, slot:number, vehicle:VehicleProfile, now:number) {
  for (let index = slot + 1; index < windows.length; index++) {
    const candidate = after.windows[index];
    if (!candidate) continue;
    if (candidate.windowDate !== undefined && candidate.windowDate !== date) continue;
    if (after.mode === "LIVE" && !canPlan({...candidate,mode:"LIVE"},now)) continue;
    if (evaluateCorridorForVehicle(candidate, vehicle).signal === "GO") return index;
  }
  return null;
}

function routeName(direction:WatchDirection) {
  return direction === "SISSU_TO_MANALI" ? "Sissu to Manali" : "Manali to Sissu";
}

export function alertMessage(input:{
  date:string; slot:number; vehicle:VehicleProfile; direction:WatchDirection; leg:WatchLeg;
  before:string; after:string; reason:string; alternativeSlot:number|null;
}) {
  const time = windows[input.slot]!.time;
  const reason = input.reason === "PORTAL_SNOW_INCREASE"
    ? `Portal snow increased by at least 2 cm. Weather is ${input.after}.`
    : `Weather changed from ${input.before} to ${input.after}.`;
  const alternative = input.alternativeSlot === null
    ? "No later GO forecast on this date."
    : `Later GO forecast: ${windows[input.alternativeSlot]!.time} IST.`;
  return `PassShift Trip Guardian • ${routeName(input.direction)} • ${input.vehicle} • ${input.leg}. ` +
    `${input.date}, ${time} IST. ${reason} ${alternative} ` +
    `Verify road access with police before leaving. ` +
    `Check the updated forecast while parked with signal.`;
}

export async function evaluate(before:Head, after:Head, now = Date.now()) {
  if (after.SK !== "LATEST" || after.isStale ||
      before.runTimeUtc >= after.runTimeUtc || before.windowDate !== after.windowDate) return;
  const date = after.targetDate ?? after.windowDate;
  const replayId = after.mode === "REPLAY" ? after.PK.split("#").at(-1) : undefined;
  if (after.mode === "LIVE" ? after.PK !== latestKey("LIVE",undefined,date).PK :
      after.mode !== "REPLAY" || !ReplayId.safeParse(replayId).success || after.PK !== partition("REPLAY",replayId)) return;
  const upcoming = (window:CorridorDiff) =>
    after.mode !== "LIVE" || canPlan({...window,mode:"LIVE"},now);
  const possible = after.windows.some((window,index) => {
    const prior = before.windows[index];
    return !!prior && upcoming(window) &&
      Boolean(flip(prior,window,"2WD") || flip(prior,window,"4X4"));
  });
  if (!possible) return;
  const seconds = Math.floor(now / 1000);
  let cursor: Record<string,unknown> | undefined;
  do {
    const page = await db.send(new QueryCommand({
      TableName:table(), KeyConditionExpression:"PK = :pk AND begins_with(SK,:scope)",
      ExpressionAttributeValues:{":pk":watchPartition(after.mode,date),":scope":(replayId ?? "LIVE") + "#"},
      ExclusiveStartKey:cursor, ConsistentRead:true
    }));
    for (const watch of (page.Items ?? []) as Watch[]) {
      if (watch.expiresAt <= seconds) continue;
      const slot = watch.slot;
      if (!Number.isInteger(slot) || !windows[slot]) continue;
      if (after.mode !== "LIVE" && watch.channel !== "test") continue;
      const prior = before.windows[slot];
      const current = after.windows[slot];
      if (!prior || !current || !upcoming(current)) continue;
      const vehicle:VehicleProfile = watch.vehicle === "4X4" ? "4X4" : "2WD";
      const reason = flip(prior,current,vehicle);
      if (!reason) continue;
      const beforeSignal = evaluateCorridorForVehicle(prior,vehicle).signal;
      const afterSignal = evaluateCorridorForVehicle(current,vehicle).signal;
      const direction:WatchDirection = watch.direction === "SISSU_TO_MANALI" ? "SISSU_TO_MANALI" : "MANALI_TO_SISSU";
      const leg:WatchLeg = watch.leg === "return" ? "return" : "outbound";
      const alternativeSlot = laterGo(after,date,slot,vehicle,now);
      const message = alertMessage({date,slot,vehicle,direction,leg,
        before:beforeSignal,after:afterSignal,reason,alternativeSlot});
      const receipt:AlertReceipt | undefined = after.mode === "REPLAY" && watch.channel === "test" ? {
        executionArn:after.executionArn,runTimeUtc:after.runTimeUtc,date,slot,vehicle,
        before:beforeSignal,after:afterSignal,reason,alternativeSlot,message
      } : undefined;
      try {
        await db.send(receipt ? new UpdateCommand({
          TableName:table(), Key:{PK:watch.PK,SK:watch.SK},
          ConditionExpression:"expiresAt > :now AND (attribute_not_exists(alertedRunId) OR alertedRunId < :run)",
          UpdateExpression:"SET alertedRunId = :run, receipt = :receipt",
          ExpressionAttributeValues:{":now":seconds,":run":after.runTimeUtc,":receipt":receipt}
        }) : new UpdateCommand({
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
      const fields = {date,window:windows[slot]!.id,reason,signal:afterSignal,
        before:beforeSignal,after:afterSignal,vehicle,direction,leg,alternativeSlot};
      if (watch.channel === "test") {
        log("ALERT_TEST_SINK",{...trace,invariantResult:"CAPTURED"},fields);
        continue;
      }
      try {
        await sns.send(new PublishCommand({
          TopicArn:env("WATCH_TOPIC_ARN"),
          Subject:"PassShift pre-departure update",
          Message:message,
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
