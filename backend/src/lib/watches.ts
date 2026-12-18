import { createHash } from "node:crypto";
import { SNSClient, SubscribeCommand } from "@aws-sdk/client-sns";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { Mode, ReplayId, TargetDate, canPlan, crossingDates, istDate, windows } from "@passshift/shared";
import { z } from "zod";
import { db, table } from "./dynamo";
import { env } from "./logger";

export const sns = new SNSClient({maxAttempts:1});
export const watchPartition = (mode:string, date:string) => "WATCH#" + mode + "#" + date;
const context = "Pre-departure only. Check while parked with signal.";
const schema = z.strictObject({
  mode:Mode, date:TargetDate, window:z.enum(windows.map(window => window.id)),
  preDeparture:z.literal(true), channel:z.enum(["test","email"]).default("test"),
  email:z.email().max(254).optional(), replayId:ReplayId.optional()
}).refine(w => (w.mode === "LIVE" && !w.replayId) ||
  (w.mode === "REPLAY" && !!w.replayId && w.channel === "test"))
  .refine(w => (w.channel === "email") === !!w.email);

export interface Watch {
  PK:string;
  SK:string;
  slot:number;
  channel:"test"|"email";
  recipient:string;
  replayId:string;
  expiresAt:number;
}

export function parseWatch(value:unknown) { return schema.safeParse(value); }
export type WatchInput = z.infer<typeof schema>;

export async function createWatch(watch:WatchInput, now:number) {
  const {mode,date,window,channel,email} = watch;
  const replayId = watch.replayId ?? "";
  const slot = windows.findIndex(w => w.id === window);
  if (mode === "LIVE" && (!crossingDates(istDate(now)).includes(date) || !canPlan({mode,windowDate:date,slot},now)))
    return undefined;
  const end = windows[slot]!.time.split("–")[1];
  const expiresAt = Math.floor((mode === "LIVE" ? Date.parse(date + "T" + end + ":00+05:30") : now + 3600000) / 1000);
  const recipient = email ? createHash("sha256").update(email.toLowerCase()).digest("hex") : "test";
  const key = {PK:watchPartition(mode,date),SK:[replayId || "LIVE",window,recipient].join("#")};
  const get = async () => (await db.send(new GetCommand({
    TableName:table(), Key:key, ConsistentRead:true
  }))).Item as Watch | undefined;
  const existing = await get();
  const seconds = Math.floor(now / 1000);
  const describe = (item:Watch) => ({
    mode,date,window,channel,expiresAt:item.expiresAt,
    status:channel === "test" ? "TEST_SINK" : "CONFIRMATION_REQUIRED",
    message:context
  });
  if (existing && existing.expiresAt > seconds) return describe(existing);
  if (email) {
    await sns.send(new SubscribeCommand({
      TopicArn:env("WATCH_TOPIC_ARN"), Protocol:"email", Endpoint:email,
      Attributes:{FilterPolicyScope:"MessageAttributes",FilterPolicy:JSON.stringify({recipient:[recipient]})}
    }));
  }
  const item:Watch = {...key,slot,channel,recipient,replayId,expiresAt};
  try {
    await db.send(new PutCommand({
      TableName:table(), Item:item,
      ConditionExpression:"attribute_not_exists(PK) OR expiresAt <= :now",
      ExpressionAttributeValues:{":now":seconds}
    }));
  } catch (error) {
    if (!(error instanceof Error && error.name === "ConditionalCheckFailedException")) throw error;
    const winner = await get();
    if (winner) return describe(winner);
    throw error;
  }
  return describe(item);
}
