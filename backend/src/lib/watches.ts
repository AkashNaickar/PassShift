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
const Vehicle = z.enum(["2WD","4X4"]);
const Direction = z.enum(["MANALI_TO_SISSU","SISSU_TO_MANALI"]);
const Leg = z.enum(["outbound","return"]);
const WindowId = z.enum(windows.map(window => window.id));
const slotOf = (id:string) => windows.findIndex(window => window.id === id);

export type WatchVehicle = z.infer<typeof Vehicle>;
export type WatchDirection = z.infer<typeof Direction>;
export type WatchLeg = z.infer<typeof Leg>;
export interface AlertReceipt {
  executionArn:string;
  runTimeUtc:string;
  date:string;
  slot:number;
  vehicle:WatchVehicle;
  before:string;
  after:string;
  reason:string;
  alternativeSlot:number|null;
  message:string;
}

const schema = z.strictObject({
  mode:Mode, date:TargetDate, window:WindowId,
  preDeparture:z.literal(true), channel:z.enum(["test","email"]).default("test"),
  email:z.email().max(254).optional(), replayId:ReplayId.optional(),
  vehicle:Vehicle.optional(), direction:Direction.optional(), leg:Leg.optional(),
  returnDate:TargetDate.optional(), returnWindow:WindowId.optional()
}).refine(w => (w.mode === "LIVE" && !w.replayId) ||
  (w.mode === "REPLAY" && !!w.replayId && w.channel === "test"))
  .refine(w => (w.channel === "email") === !!w.email)
  .refine(w => {
    const hasDate = w.returnDate !== undefined;
    const hasWindow = w.returnWindow !== undefined;
    if (!hasDate && !hasWindow) return true;
    if (w.mode !== "LIVE" || !hasDate || !hasWindow) return false;
    const outSlot = slotOf(w.window);
    const backSlot = slotOf(w.returnWindow!);
    const days = (Date.parse(w.returnDate + "T00:00:00Z") - Date.parse(w.date + "T00:00:00Z")) / 86400000;
    return Number.isFinite(days) && days >= 0 && days <= 2 && backSlot >= 0 &&
      (days > 0 || backSlot > outSlot);
  });

export interface Watch {
  PK:string;
  SK:string;
  slot:number;
  channel:"test"|"email";
  recipient:string;
  replayId:string;
  expiresAt:number;
  vehicle?:WatchVehicle;
  direction?:WatchDirection;
  leg?:WatchLeg;
  alertedRunId?:string;
  receipt?:AlertReceipt;
}

export function parseWatch(value:unknown) { return schema.safeParse(value); }
export type WatchInput = z.infer<typeof schema>;

const reverseDirection = (direction:WatchDirection):WatchDirection =>
  direction === "MANALI_TO_SISSU" ? "SISSU_TO_MANALI" : "MANALI_TO_SISSU";

function expiresAt(mode:Mode, date:string, slot:number, now:number) {
  const end = windows[slot]!.time.split("–")[1];
  return Math.floor((mode === "LIVE" ? Date.parse(date + "T" + end + ":00+05:30") : now + 3600000) / 1000);
}

function validReceipt(value:unknown): value is AlertReceipt {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const receipt = value as Record<string, unknown>;
  return typeof receipt.executionArn === "string" &&
    typeof receipt.runTimeUtc === "string" &&
    typeof receipt.date === "string" &&
    typeof receipt.slot === "number" && Number.isInteger(receipt.slot) &&
    (receipt.vehicle === "2WD" || receipt.vehicle === "4X4") &&
    typeof receipt.before === "string" && typeof receipt.after === "string" &&
    typeof receipt.reason === "string" &&
    (receipt.alternativeSlot === null ||
      (typeof receipt.alternativeSlot === "number" && Number.isInteger(receipt.alternativeSlot))) &&
    typeof receipt.message === "string";
}

function capturedReceipt(item:Watch, expected:{
  date:string; slot:number; vehicle:WatchVehicle; replayId:string;
}) {
  if (item.channel !== "test" || item.replayId !== expected.replayId || item.slot !== expected.slot) return undefined;
  const receipt = item.receipt;
  if (!validReceipt(receipt)) return undefined;
  if (item.alertedRunId !== receipt.runTimeUtc) return undefined;
  if ((item.vehicle ?? "2WD") !== expected.vehicle) return undefined;
  if (receipt.date !== expected.date || receipt.slot !== expected.slot ||
      receipt.vehicle !== expected.vehicle) return undefined;
  return receipt;
}

async function putWatch(item:Watch, seconds:number) {
  try {
    await db.send(new PutCommand({
      TableName:table(), Item:item,
      ConditionExpression:"attribute_not_exists(PK) OR expiresAt <= :now",
      ExpressionAttributeValues:{":now":seconds}
    }));
    return undefined;
  } catch (error) {
    if (error instanceof Error && error.name === "ConditionalCheckFailedException") return error;
    throw error;
  }
}

export async function createWatch(watch:WatchInput, now:number) {
  const {mode,date,window,channel,email} = watch;
  const replayId = watch.replayId ?? "";
  const slot = slotOf(window);
  const vehicle:WatchVehicle = watch.vehicle === "4X4" ? "4X4" : "2WD";
  const direction:WatchDirection = watch.direction === "SISSU_TO_MANALI" ? "SISSU_TO_MANALI" : "MANALI_TO_SISSU";
  const leg:WatchLeg = watch.leg === "return" ? "return" : "outbound";
  if (slot < 0 || (channel === "email") !== !!email) return undefined;
  let returnSpec: {date:string; window:string; slot:number} | undefined;
  if (mode === "LIVE") {
    if (watch.replayId) return undefined;
    const horizon = crossingDates(istDate(now));
    if (!horizon.includes(date) || !canPlan({mode,windowDate:date,slot},now)) return undefined;
    if (watch.returnDate !== undefined || watch.returnWindow !== undefined) {
      if (!watch.returnDate || !watch.returnWindow) return undefined;
      const returnSlot = slotOf(watch.returnWindow);
      if (returnSlot < 0 || !horizon.includes(watch.returnDate) ||
          !canPlan({mode,windowDate:watch.returnDate,slot:returnSlot},now) ||
          !(watch.returnDate > date || (watch.returnDate === date && returnSlot > slot))) return undefined;
      returnSpec = {date:watch.returnDate,window:watch.returnWindow,slot:returnSlot};
    }
  } else {
    if (mode !== "REPLAY" || !watch.replayId || channel !== "test" || email ||
        watch.returnDate !== undefined || watch.returnWindow !== undefined) return undefined;
  }
  const recipient = email ? createHash("sha256").update(email.toLowerCase()).digest("hex") : "test";
  const key = {PK:watchPartition(mode,date),SK:[replayId || "LIVE",window,recipient].join("#")};
  const get = async (target = key) => (await db.send(new GetCommand({
    TableName:table(), Key:target, ConsistentRead:true
  }))).Item as Watch | undefined;
  const existing = await get();
  const seconds = Math.floor(now / 1000);
  const describe = (item:Watch) => {
    const base = {
      mode,date,window,channel,expiresAt:item.expiresAt,
      status:channel === "test" ? "TEST_SINK" : "CONFIRMATION_REQUIRED",
      message:context
    };
    if (mode === "REPLAY" && channel === "test" && replayId) {
      const receipt = capturedReceipt(item,{date,slot,vehicle,replayId});
      if (receipt) return {...base,receipt};
    }
    return base;
  };
  const unexpired = !!existing && existing.expiresAt > seconds;
  if (unexpired && !returnSpec) return describe(existing!);
  if (email && !unexpired) {
    await sns.send(new SubscribeCommand({
      TopicArn:env("WATCH_TOPIC_ARN"), Protocol:"email", Endpoint:email,
      Attributes:{FilterPolicyScope:"MessageAttributes",FilterPolicy:JSON.stringify({recipient:[recipient]})}
    }));
  }
  const item:Watch = {
    ...key,slot,channel,recipient,replayId,vehicle,direction,leg,
    expiresAt:expiresAt(mode,date,slot,now)
  };
  let primary = existing ?? item;
  if (!unexpired) {
    const conflict = await putWatch(item,seconds);
    primary = item;
    if (conflict) {
      const winner = await get();
      if (!winner) throw conflict;
      primary = winner;
    }
  }
  if (returnSpec) {
    const returnItem:Watch = {
      PK:watchPartition(mode,returnSpec.date),
      SK:[replayId || "LIVE",returnSpec.window,recipient].join("#"),
      slot:returnSpec.slot,channel,recipient,replayId,vehicle,
      direction:reverseDirection(direction),leg:"return",
      expiresAt:expiresAt(mode,returnSpec.date,returnSpec.slot,now)
    };
    // The return leg shares the single subscription and is written idempotently.
    await putWatch(returnItem,seconds);
  }
  return describe(primary);
}
