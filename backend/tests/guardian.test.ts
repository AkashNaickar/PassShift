import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeSuite, partition, REPLAY_TIMES, windows,
  type CorridorDiff, type Signal } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";
import { db, latestKey } from "../src/lib/dynamo";
import { createWatch, parseWatch, sns, watchPartition, type Watch } from "../src/lib/watches";
import { alertMessage, evaluate, flip } from "../src/handlers/alertEvaluator";

type Transport = { send(command: { input: Record<string, unknown> }): Promise<Record<string, unknown>> };
const intercept = (client: unknown) => vi.spyOn(client as Transport, "send")
  .mockRejectedValue(new Error("Unexpected AWS call"));
const topic = "arn:aws:sns:ap-south-1:000000000000:watches";
const replayId = "123e4567-e89b-42d3-a456-426614174000";
const suite = computeSuite("REPLAY",{raw:replayRaw(1),runTimeUtc:REPLAY_TIMES[0]});

function fakeWindow(slot:number, mode:"LIVE"|"REPLAY", date:string, signal:Signal,
  snow:number, low:number, portalSouth?:number):CorridorDiff {
  const source = suite.windows[slot]!;
  const checkpoints = source.checkpoints.map((point,index) => ({
    ...point,
    snowfallCm: index === 2 ? (portalSouth ?? snow) : index === 3 ? 0 : point.snowfallCm
  }));
  return {...source,slot,mode,windowDate:date,runTimeUtc:REPLAY_TIMES[0],signal,
    reason:signal === "GO" ? "STABLE" : signal === "CAUTION" ? "PORTAL SNOW" : "HEAVY PORTAL SNOW",
    verdictText:"Base forecast",
    metrics:{maxPortalSnowfallCm:snow,minPortalTempC:low,maxSnowfallDeltaCm:0,tempDeltaC:0},
    checkpoints};
}

type FakeHead = Parameters<typeof evaluate>[0];
function liveHead(runTimeUtc:string, day:string, slots:CorridorDiff[], pk?:string):FakeHead {
  const date = day;
  return {PK:pk ?? latestKey("LIVE",undefined,date).PK,SK:"LATEST",mode:"LIVE",windowDate:date,
    targetDate:date,runTimeUtc,executionArn:"arn:aws:states:ap-south-1:000000000000:execution:passshift:live",
    isStale:false,windows:slots} as unknown as FakeHead;
}
function replayHead(runTimeUtc:string, slots:CorridorDiff[], executionArn:string):FakeHead {
  return {PK:partition("REPLAY",replayId),SK:"LATEST",mode:"REPLAY",windowDate:"2026-12-10",
    runTimeUtc,executionArn,isStale:false,windows:slots} as unknown as FakeHead;
}
const liveSlots = (date:string, signal:Signal, snow=0.5, low=2):CorridorDiff[] =>
  windows.map((_,slot) => fakeWindow(slot,"LIVE",date,signal,snow,low));

beforeEach(() => {
  vi.stubEnv("TABLE_NAME","passshift");
  vi.stubEnv("WATCH_TOPIC_ARN",topic);
  vi.stubEnv("AWS_REGION","ap-south-1");
  vi.spyOn(console,"log").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("Trip Guardian watch contract",()=>{
  it("extends the strict schema with optional vehicle, direction, leg and paired LIVE return",()=>{
    const legacy = {mode:"LIVE",date:"2026-12-19",window:windows[0]!.id,preDeparture:true,channel:"test"};
    expect(parseWatch(legacy).success).toBe(true);
    expect(parseWatch({...legacy,vehicle:"4X4",direction:"SISSU_TO_MANALI",leg:"return",
      returnDate:"2026-12-19",returnWindow:windows[2]!.id}).success).toBe(true);
    expect(parseWatch({...legacy,returnDate:"2026-12-20",returnWindow:windows[0]!.id}).success).toBe(true);
    expect(parseWatch({...legacy,vehicle:"AWD"}).success).toBe(false);
    expect(parseWatch({...legacy,direction:"OTHER"}).success).toBe(false);
    expect(parseWatch({...legacy,leg:"middle"}).success).toBe(false);
    expect(parseWatch({...legacy,returnDate:"2026-12-19"}).success).toBe(false);
    expect(parseWatch({...legacy,returnWindow:windows[1]!.id}).success).toBe(false);
    expect(parseWatch({...legacy,returnDate:"2026-12-19",returnWindow:windows[0]!.id}).success).toBe(false);
    expect(parseWatch({...legacy,returnDate:"2026-12-18",returnWindow:windows[0]!.id}).success).toBe(false);
    expect(parseWatch({...legacy,returnDate:"2026-12-22",returnWindow:windows[0]!.id}).success).toBe(false);
    expect(parseWatch({...legacy,mode:"REPLAY",replayId,channel:"test",
      returnDate:"2026-12-19",returnWindow:windows[2]!.id}).success).toBe(false);
  });

  it("strictly prohibits replay email before any AWS mutation",async()=>{
    const send = intercept(db);
    const subscribe = intercept(sns);
    const base = {mode:"REPLAY",date:"2026-12-10",window:windows[0]!.id,preDeparture:true,
      replayId,channel:"email",email:"rider@example.com"};
    expect(parseWatch(base).success).toBe(false);
    await expect(createWatch(base as never,Date.now())).resolves.toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
  });

  it("subscribes once then writes an idempotent reversed return watch without storing email",async()=>{
    const now = Date.parse("2026-12-18T18:00:00Z");
    const parsed = parseWatch({
      mode:"LIVE",date:"2026-12-19",window:windows[0]!.id,preDeparture:true,
      channel:"email",email:"Rider@Example.com",vehicle:"4X4",
      direction:"SISSU_TO_MANALI",leg:"outbound",returnDate:"2026-12-19",returnWindow:windows[2]!.id
    });
    if (!parsed.success) throw new Error("round-trip watch should parse");
    const send = intercept(db).mockResolvedValueOnce({}).mockResolvedValueOnce({}).mockResolvedValueOnce({});
    const subscribe = vi.spyOn(sns,"send").mockResolvedValue({} as never);
    const result = await createWatch(parsed.data,now);
    expect(result).toMatchObject({status:"CONFIRMATION_REQUIRED",date:"2026-12-19",window:windows[0]!.id});
    expect(result && "receipt" in result).toBe(false);
    expect(subscribe).toHaveBeenCalledTimes(1);
    const recipient = createHash("sha256").update("rider@example.com").digest("hex");
    const command = subscribe.mock.calls[0]![0] as {input:{Protocol:string;Endpoint:string;Attributes:Record<string,string>}};
    expect(command.input).toMatchObject({Protocol:"email",Endpoint:"Rider@Example.com"});
    expect(JSON.parse(command.input.Attributes.FilterPolicy!)).toEqual({recipient:[recipient]});

    expect(send).toHaveBeenCalledTimes(3);
    const primary = send.mock.calls[1]![0].input.Item as Watch;
    const returned = send.mock.calls[2]![0].input.Item as Watch;
    expect(primary).toMatchObject({PK:watchPartition("LIVE","2026-12-19"),
      SK:["LIVE",windows[0]!.id,recipient].join("#"),slot:0,channel:"email",recipient,
      replayId:"",vehicle:"4X4",direction:"SISSU_TO_MANALI",leg:"outbound"});
    expect(returned).toMatchObject({PK:watchPartition("LIVE","2026-12-19"),
      SK:["LIVE",windows[2]!.id,recipient].join("#"),slot:2,channel:"email",recipient,
      replayId:"",vehicle:"4X4",direction:"MANALI_TO_SISSU",leg:"return"});
    expect(returned.expiresAt).toBeGreaterThan(primary.expiresAt);
    for (const item of [primary,returned]) {
      expect(item).not.toHaveProperty("email");
      expect(JSON.stringify(item).toLowerCase()).not.toContain("rider@example.com");
    }

    send.mockReset();
    send.mockResolvedValueOnce({Item:{...primary,expiresAt:Math.floor(now/1000)+7200}})
      .mockResolvedValueOnce({});
    const repeated = await createWatch(parsed.data,now);
    expect(repeated).toMatchObject({status:"CONFIRMATION_REQUIRED",window:windows[0]!.id});
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]![0].input).toMatchObject({ConsistentRead:true,Key:{PK:primary.PK,SK:primary.SK}});
    expect(send.mock.calls[1]![0].input).toMatchObject({
      Item:returned,
      ConditionExpression:"attribute_not_exists(PK) OR expiresAt <= :now"
    });
  });

  it("validates both LIVE dates within the horizon before any mutation",async()=>{
    const now = Date.parse("2026-12-18T18:00:00Z");
    const parsed = parseWatch({mode:"LIVE",date:"2026-12-19",window:windows[0]!.id,preDeparture:true,
      channel:"email",email:"rider@example.com",returnDate:"2026-12-21",returnWindow:windows[0]!.id});
    if (!parsed.success) throw new Error("schema only checks the two-day span");
    const send = intercept(db);
    const subscribe = intercept(sns);
    await expect(createWatch(parsed.data,now)).resolves.toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
    const past = parseWatch({mode:"LIVE",date:"2026-12-18",window:windows[0]!.id,preDeparture:true,channel:"test"});
    if (!past.success) throw new Error("fixture should parse structurally");
    await expect(createWatch(past.data,now)).resolves.toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("Trip Guardian alerts and replay receipts",()=>{
  it("flags vehicle-adjusted downgrades, caution to hold and a two-centimetre portal surge",()=>{
    const date = "2026-12-10";
    const go = fakeWindow(0,"REPLAY",date,"GO",0.5,2);
    const cautionLow = fakeWindow(0,"REPLAY",date,"GO",1,2);
    const caution = fakeWindow(0,"REPLAY",date,"CAUTION",0.5,2);
    const hold = fakeWindow(0,"REPLAY",date,"HOLD",0.5,2);
    expect(flip(go,caution,"4X4")).toBe("SIGNAL_DOWNGRADE");
    expect(flip(go,cautionLow,"2WD")).toBe("SIGNAL_DOWNGRADE");
    expect(flip(go,cautionLow,"4X4")).toBeUndefined();
    expect(flip(caution,hold,"4X4")).toBe("SIGNAL_DOWNGRADE");
    expect(flip(caution,fakeWindow(0,"REPLAY",date,"CAUTION",0.5,2,2.5),"4X4"))
      .toBe("PORTAL_SNOW_INCREASE");
    expect(flip(caution,go,"4X4")).toBeUndefined();
    const message = alertMessage({date,slot:0,vehicle:"2WD",direction:"MANALI_TO_SISSU",leg:"outbound",
      before:"GO",after:"CAUTION",reason:"SIGNAL_DOWNGRADE",alternativeSlot:null});
    expect(message).toContain("PassShift Trip Guardian • Manali to Sissu • 2WD • outbound.");
    expect(message).toContain(`${date}, ${windows[0]!.time} IST.`);
    expect(message).toContain("Weather changed from GO to CAUTION.");
    expect(message).toContain("No later GO forecast on this date.");
    expect(message).toContain("Verify road access with police before leaving.");
    expect(message).not.toMatch(/MANALI_TO_SISSU|SIGNAL_DOWNGRADE|GO to CAUTION.*slot/i);
  });

  it("builds personalized SNS messages with a later GO slot for the watch vehicle",async()=>{
    const date = "2026-12-19";
    const now = Date.parse("2026-12-18T18:00:00Z");
    const beforeSlots = liveSlots(date,"GO",0.5,2);
    const afterSlots = liveSlots(date,"GO",0.5,2);
    afterSlots[0] = fakeWindow(0,"LIVE",date,"GO",1,2);
    afterSlots[1] = fakeWindow(1,"LIVE",date,"GO",1,2);
    afterSlots[2] = fakeWindow(2,"LIVE",date,"GO",0.2,2);
    const before = liveHead("2026-12-18T12:00:00Z",date,beforeSlots);
    const after = liveHead("2026-12-18T18:00:00Z",date,afterSlots);
    const recipient = "opaque-2wd";
    const watch2:Watch = {PK:watchPartition("LIVE",date),SK:["LIVE",windows[0]!.id,recipient].join("#"),
      slot:0,channel:"email",recipient,replayId:"",expiresAt:now/1000+14400,
      vehicle:"2WD",direction:"MANALI_TO_SISSU",leg:"outbound"};
    const watch4:Watch = {...watch2,SK:["LIVE",windows[0]!.id,"opaque-4x4"].join("#"),
      recipient:"opaque-4x4",vehicle:"4X4"};
    const send = intercept(db).mockResolvedValueOnce({Items:[watch2,watch4]}).mockResolvedValueOnce({});
    const publish = intercept(sns).mockResolvedValue({});
    await evaluate(before,after,now);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]![0].input).toMatchObject({Key:{PK:watch2.PK,SK:watch2.SK}});
    expect(publish).toHaveBeenCalledTimes(1);
    const message = String((publish.mock.calls[0]![0].input as {Message:string}).Message);
    expect(message).toContain("Manali to Sissu");
    expect(message).not.toContain("MANALI_TO_SISSU");
    expect(message).toContain(date);
    expect(message).toContain(`${windows[0]!.time} IST`);
    expect(message).toContain("2WD");
    expect(message).toContain("Weather changed from GO to CAUTION.");
    expect(message).toContain(`Later GO forecast: ${windows[2]!.time} IST.`);
    expect(message).toContain("Verify road access with police before leaving.");
    expect(message).not.toMatch(/SIGNAL_DOWNGRADE|slot \d/);
    expect(message).not.toContain("4X4");
    expect(publish.mock.calls[0]![0].input).toMatchObject({
      MessageAttributes:{recipient:{StringValue:recipient}}
    });
  });

  it("skips past LIVE slots and emits no message for historical windows",async()=>{
    const date = "2026-12-19";
    const now = Date.parse("2026-12-19T01:00:00Z");
    const beforeSlots = liveSlots(date,"GO",0.5,2);
    const afterSlots = liveSlots(date,"GO",0.5,2);
    afterSlots[0] = fakeWindow(0,"LIVE",date,"HOLD",0.5,2);
    const send = intercept(db);
    const publish = intercept(sns);
    await evaluate(liveHead("2026-12-18T12:00:00Z",date,beforeSlots),
      liveHead("2026-12-18T18:00:00Z",date,afterSlots),now);
    expect(send).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("captures an isolated replay receipt atomically with the alert lock and returns it on repeat",async()=>{
    const date = "2026-12-10";
    const now = Date.parse("2026-12-18T18:00:00Z");
    const beforeSlots = windows.map((_,slot) => fakeWindow(slot,"REPLAY",date,"GO",0.5,2));
    const afterSlots = windows.map((_,slot) => fakeWindow(slot,"REPLAY",date,"GO",0.5,2));
    afterSlots[0] = fakeWindow(0,"REPLAY",date,"CAUTION",0.5,2);
    afterSlots[1] = fakeWindow(1,"REPLAY",date,"HOLD",0.5,2);
    afterSlots[2] = fakeWindow(2,"REPLAY",date,"GO",0.5,2);
    const before = replayHead(REPLAY_TIMES[0],beforeSlots,"arn:aws:states:ap-south-1:000000000000:execution:passshift:one");
    const after = replayHead(REPLAY_TIMES[1],afterSlots,"arn:aws:states:ap-south-1:000000000000:execution:passshift:two");
    const watch:Watch = {PK:watchPartition("REPLAY",date),
      SK:[replayId,windows[0]!.id,"test"].join("#"),slot:0,channel:"test",recipient:"test",
      replayId,expiresAt:now/1000+3600,vehicle:"2WD",direction:"SISSU_TO_MANALI",leg:"return"};
    const send = intercept(db).mockResolvedValueOnce({Items:[watch]}).mockResolvedValueOnce({});
    const publish = intercept(sns);
    await evaluate(before,after,now);
    expect(publish).not.toHaveBeenCalled();
    const update = send.mock.calls[1]![0].input;
    expect(update.ConditionExpression).toContain("alertedRunId < :run");
    expect(update.UpdateExpression).toBe("SET alertedRunId = :run, receipt = :receipt");
    const values = update.ExpressionAttributeValues as {":run":string;":receipt":Record<string,unknown>};
    expect(values[":run"]).toBe(REPLAY_TIMES[1]);
    const receipt = values[":receipt"];
    expect(receipt).toMatchObject({
      executionArn:after.executionArn,runTimeUtc:REPLAY_TIMES[1],date,slot:0,vehicle:"2WD",
      before:"GO",after:"CAUTION",reason:"SIGNAL_DOWNGRADE",alternativeSlot:2
    });
    expect(Object.keys(receipt).sort()).toEqual(["after","alternativeSlot","before","date","executionArn",
      "message","reason","runTimeUtc","slot","vehicle"]);
    expect(String(receipt.message)).toContain("Sissu to Manali");
    expect(String(receipt.message)).toContain("• 2WD • return.");
    expect(String(receipt.message)).toContain(`Later GO forecast: ${windows[2]!.time} IST.`);
    expect(String(receipt.message)).toContain("Verify road access with police before leaving.");
    expect(String(receipt.message)).not.toMatch(/SISSU_TO_MANALI|SIGNAL_DOWNGRADE|slot \d/);

    const parsed = parseWatch({mode:"REPLAY",date,window:windows[0]!.id,preDeparture:true,
      channel:"test",replayId,vehicle:"2WD",direction:"SISSU_TO_MANALI",leg:"return"});
    if (!parsed.success) throw new Error("replay watch should parse");
    send.mockReset();
    const stored:Watch = {...watch,alertedRunId:REPLAY_TIMES[1],
      receipt:receipt as unknown as NonNullable<Watch["receipt"]>};
    send.mockResolvedValueOnce({Item:stored});
    const repeated = await createWatch(parsed.data,now);
    expect(send.mock.calls[0]![0].input).toMatchObject({ConsistentRead:true,Key:{PK:watch.PK,SK:watch.SK}});
    expect(repeated && "receipt" in repeated ? repeated.receipt : undefined).toEqual(receipt);
    expect(send).toHaveBeenCalledTimes(1);

    send.mockReset();
    send.mockResolvedValueOnce({Item:{...stored,alertedRunId:REPLAY_TIMES[0]}});
    const mismatched = await createWatch(parsed.data,now);
    expect(mismatched && "receipt" in mismatched).toBe(false);
  });
});
