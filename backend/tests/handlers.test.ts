import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHECKPOINTS, computeSuite, FENCE, partition, REPLAY_TIMES, Trigger, windowFor } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";
import { db, latestKey } from "../src/lib/dynamo";
import { s3 } from "../src/lib/s3";
import { handler as fetchRun, missingCycles } from "../src/handlers/fetchForecast";
import { handler as archive } from "../src/handlers/archiveSnapshot";
import { publish } from "../src/handlers/computeAndPublish";
import { handler as stale } from "../src/handlers/markStaleLkg";
import { route, sfn } from "../src/handlers/api";
import workflow from "../../statemachine/ingest.asl.json";
import { emitMetric } from "../src/lib/logger";
import { fetchOpenMeteo, validateForecast } from "../src/lib/openMeteo";
import { createWatch, parseWatch, sns, watchPartition } from "../src/lib/watches";
import { evaluate, flip, handler as alertStream } from "../src/handlers/alertEvaluator";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import { windows } from "@passshift/shared";
import { CooldownError, enforceCooldown } from "../src/lib/cooldown";

// Spy at the transport boundary. The handlers still construct the actual SDK commands.
type Transport = { send(command: { input: Record<string, unknown> }): Promise<Record<string, unknown>> };
const intercept = (client: unknown) => vi.spyOn(client as Transport, "send")
  .mockRejectedValue(new Error("Unexpected AWS call"));
const failure = (name: string) => Object.assign(new Error(name), { name });
const machine = "arn:aws:states:ap-south-1:000000000000:stateMachine:passshift";
const executionArn = machine.replace(":stateMachine:", ":execution:") + ":test";
const runTimeUtc = REPLAY_TIMES[0];
const request = Trigger.parse({ mode: "REPLAY", runStep: 1 });
const base = { request, executionArn, startedAt: "2026-12-18T01:00:00.000Z" };
const s3RawKey = "snapshots/REPLAY/suite/" + runTimeUtc + ".json";
const input = { ...base, runTimeUtc, s3RawKey };
const object = (v: unknown) => ({ Body: { transformToString: async () => JSON.stringify(v) } });

beforeEach(() => {
  vi.stubEnv("TABLE_NAME", "passshift");
  vi.stubEnv("BUCKET_NAME", "test-bucket");
  vi.stubEnv("MACHINE_ARN", machine);
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("EMF metrics", () => {
  it("emits valid bounded dimensions and skips invalid measurements", () => {
    emitMetric("PublishOutcome", 1, "Count", { mode: "LIVE" });
    const record = JSON.parse(String(vi.mocked(console.log).mock.calls.at(-1)?.[0]));
    expect(record._aws.CloudWatchMetrics[0]).toMatchObject({ Namespace: "PassShift", Dimensions: [["mode"]], Metrics: [{ Name: "PublishOutcome", Unit: "Count" }] });
    emitMetric("bad name", Number.NaN, "Count");
    expect(console.log).toHaveBeenCalledTimes(1);
  });
});

describe("pre-departure watches",()=>{
  it("requires parked opt-in and stores an expiring test sink watch",async()=>{
    expect(parseWatch({mode:"LIVE",date:"2026-12-19",window:windows[0]!.id}).success).toBe(false);
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-18T18:00:00Z"));
    const send=intercept(db).mockResolvedValueOnce({}).mockResolvedValueOnce({});
    const parsed=parseWatch({mode:"LIVE",date:"2026-12-19",window:windows[0]!.id,preDeparture:true,channel:"test"});
    if (!parsed.success) throw new Error("test watch should parse");
    const result=await createWatch(parsed.data,Date.now());
    expect(result).toMatchObject({status:"TEST_SINK"});
    expect((send.mock.calls[1]![0].input.Item as {PK:string}).PK).toBe(watchPartition("LIVE","2026-12-19"));
    expect((send.mock.calls[1]![0].input.Item as {expiresAt:number}).expiresAt).toBeGreaterThan(Math.floor(Date.now()/1000));
  });
  it("subscribes email with a recipient-specific SNS filter",async()=>{
    vi.stubEnv("AWS_REGION","ap-south-1"); vi.stubEnv("WATCH_TOPIC_ARN","arn:aws:sns:ap-south-1:000000000000:watches");
    vi.useFakeTimers();vi.setSystemTime(new Date("2026-12-18T18:00:00Z"));
    intercept(db).mockResolvedValueOnce({}).mockResolvedValueOnce({});
    const sub=vi.spyOn(sns,"send").mockResolvedValue({} as never);
    const parsed=parseWatch({mode:"LIVE",date:"2026-12-19",window:windows[0]!.id,preDeparture:true,channel:"email",email:"rider@example.com"});
    if (!parsed.success) throw new Error("email watch should parse");
    await createWatch(parsed.data,Date.now());
    const command=sub.mock.calls[0]![0] as {input:{Attributes:Record<string,string>}};
    expect(JSON.parse(command.input.Attributes.FilterPolicy!)).toHaveProperty("recipient");
  });
  it.each(["test","email"] as const)("deduplicates a pre-departure %s alert when a stream record is replayed",async channel=>{
    const topic = "arn:aws:sns:ap-south-1:000000000000:watches";
    vi.stubEnv("WATCH_TOPIC_ARN",topic);
    const date = "2026-12-07";
    const now = Date.parse("2026-12-06T21:00:00Z");
    const head = (step:1|2, signal:"GO"|"HOLD") => {
      const runTimeUtc = step === 1 ? REPLAY_TIMES[0] : REPLAY_TIMES[1];
      const suite = computeSuite("LIVE",{raw:replayRaw(step),runTimeUtc},[],date);
      return {...suite,...latestKey("LIVE",undefined,date),executionArn,targetDate:date,signal,
        windows:suite.windows.map(window => ({...window,signal})),s3RawKey:"raw",s3DiffKey:"diff",
        publishedAtUtc:new Date(now).toISOString(),lastAttemptUtc:new Date(now).toISOString(),
        isStale:false,staleReason:null,lastErrorCode:null};
    };
    const before = head(1,"GO");
    const after = head(2,"HOLD");
    const recipient = "opaque-recipient";
    const watch = {PK:watchPartition("LIVE",date),SK:"LIVE#"+windows[0].id+"#"+recipient,
      slot:0,channel,recipient,replayId:"",expiresAt:now/1000+14400};
    const read = intercept(db).mockResolvedValueOnce({Items:[watch]}).mockResolvedValueOnce({})
      .mockResolvedValueOnce({Items:[watch]}).mockRejectedValueOnce(failure("ConditionalCheckFailedException"));
    const snsSend = intercept(sns).mockResolvedValue({});
    expect(flip(before.windows[0]!,after.windows[0]!)).toBe("SIGNAL_DOWNGRADE");
    await evaluate(before,after,now);
    await evaluate(before,after,now);
    for (const index of [1,3]) expect(read.mock.calls[index]![0].input).toMatchObject({
      ConditionExpression:expect.stringContaining("alertedRunId < :run"),
      ExpressionAttributeValues:{":run":after.runTimeUtc}
    });
    if (channel === "email") {
      expect(snsSend).toHaveBeenCalledTimes(1);
      expect(snsSend.mock.calls[0]![0].input).toMatchObject({
        TopicArn:topic,MessageAttributes:{recipient:{StringValue:recipient}}
      });
    } else {
      expect(snsSend).not.toHaveBeenCalled();
      expect(vi.mocked(console.log).mock.calls.filter(([line]) => String(line).includes("ALERT_TEST_SINK"))).toHaveLength(1);
    }
  });
  it("parses unmarshalled stream images and ignores stale event types",async()=>{
    const send=intercept(db);
    const result=await alertStream({Records:[{eventName:"INSERT",dynamodb:{SequenceNumber:"1"}}] } as never,{} as never,()=>{});
    expect(result).toEqual({batchItemFailures:[]});
    expect(send).not.toHaveBeenCalled();
    expect(typeof unmarshall).toBe("function");
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("fetch and recovery", () => {
  it.each([[429, "UpstreamRateLimitError"], [503, "UpstreamServerError"],
    [400, "InvalidForecastError"], [200, "InvalidForecastError"]] as const)(
    "maps HTTP %s with an invalid body to %s", async (status, name) => {
      await expect(fetchOpenMeteo(runTimeUtc, async () => new Response("{}", { status })))
        .rejects.toMatchObject({ name });
    });

  it("aborts an unresponsive fetch at eight seconds", async () => {
    vi.useFakeTimers();
    const pending = fetchOpenMeteo(runTimeUtc, (_, init) => new Promise((_, reject) =>
      init!.signal!.addEventListener("abort", () => reject(new Error("abort")))));
    const check = expect(pending).rejects.toMatchObject({ name: "UpstreamTimeoutError" });
    await vi.advanceTimersByTimeAsync(8000);
    await check;
  });

  it.each([["429", "UpstreamRateLimitError"], ["TIMEOUT", "UpstreamTimeoutError"]] as const)(
    "connects %s to retries, catch and a metadata-only update", async (injectFault, error) => {
      const dbSend = intercept(db).mockResolvedValueOnce({ Attributes: { signal: "HOLD", runTimeUtc } });
      await expect(fetchRun({ ...base, request: { ...request, injectFault } }))
        .rejects.toMatchObject({ name: error });
      const task = workflow.States.FetchForecast;
      expect(task.Retry[0]).toMatchObject({ IntervalSeconds: 2, MaxAttempts: 2, BackoffRate: 2,
        ErrorEquals: expect.arrayContaining([error]) });
      expect(task.Catch[0]).toMatchObject({ Next: "MarkStaleLKG", ResultPath: "$.failure",
        ErrorEquals: expect.arrayContaining([error]) });
      await expect(stale({ ...base, failure: { Error: error } })).resolves.toMatchObject({
        status: "STALE_LKG", signal: "HOLD", reason: injectFault
      });
      const { UpdateExpression, ConditionExpression } = dbSend.mock.calls[0]![0].input;
      expect(ConditionExpression).toContain("attribute_exists(PK)");
      expect(ConditionExpression).toContain("lastAttemptUtc <= :attempt");
      expect(String(UpdateExpression).slice(4).split(", ").map(s => s.split(" ")[0]))
        .toEqual(["isStale", "staleReason", "lastAttemptUtc", "lastErrorCode"]);
    });

  it("never creates a stale record without a baseline", async () => {
    intercept(db).mockRejectedValueOnce(failure("ConditionalCheckFailedException"));
    await expect(stale({ ...base, failure: { Error: "UpstreamTimeoutError" } }))
      .resolves.toMatchObject({ status: "UNAVAILABLE" });
  });
});

describe("fresh forecast padding", () => {
  const freshRunTime = "2026-12-19T06:00:00Z";
  const freshTargetDay = windowFor("LIVE", freshRunTime);
  type LivePoint = {
    location_id: number;
    latitude: number; longitude: number; elevation: number; utc_offset_seconds: number;
    hourly_units: { time: string; snowfall: string; temperature_2m: string; wind_gusts_10m: string };
    hourly: {
      time: string[];
      temperature_2m: (number | null)[];
      snowfall: (number | null)[];
      wind_gusts_10m: (number | null)[];
    };
  };
  const freshForecast = (): LivePoint[] => {
    const start = Date.parse(freshRunTime);
    const stamps = Array.from({ length: 120 }, (_, hour) =>
      new Date(start + hour * 3_600_000).toISOString().slice(0, 16));
    return CHECKPOINTS.map((site, siteIndex) => ({
      location_id: siteIndex,
      latitude: site.lat, longitude: site.lon, elevation: site.elevation,
      utc_offset_seconds: 0,
      hourly_units: {
        time: "iso8601", snowfall: "cm", temperature_2m: "°C", wind_gusts_10m: "km/h"
      },
      hourly: {
        time: [...stamps],
        temperature_2m: stamps.map((_, hour) => hour <= 72 ? 2 + siteIndex + hour / 100 : null),
        snowfall: stamps.map((_, hour) => hour === 0 || hour > 72 ? null : 0.1 + siteIndex / 10),
        wind_gusts_10m: stamps.map((_, hour) => hour === 0 || hour > 72 ? null : 12 + siteIndex + hour / 100)
      }
    }));
  };
  const clearHours = (raw: LivePoint[], from: number, to = from) => {
    for (const point of raw) for (const variable of
      ["temperature_2m", "snowfall", "wind_gusts_10m"] as const)
      for (let hour = from; hour <= to; hour++) point.hourly[variable][hour] = null;
  };

  it("accepts the real 120-hour 06Z layout with a synchronized all-null tail after 73 hours", async () => {
    const raw = freshForecast();
    expect(() => validateForecast(raw, freshRunTime, freshTargetDay, "2026-12-19")).not.toThrow();
    const result = await fetchOpenMeteo(freshRunTime, async () => Response.json(raw), undefined,
      { attemptedAt: "2026-12-19T07:00:00.000Z", executionArn, firstDate: "2026-12-19" });
    expect(result).toEqual(raw);
    expect((result as LivePoint[])[0]!.hourly.temperature_2m[119]).toBeNull();
  });

  it("keeps archived padding behavior unchanged", () => {
    const raw = freshForecast();
    clearHours(raw, 60, 119);
    expect(() => validateForecast(raw, freshRunTime, freshTargetDay, undefined, true)).not.toThrow();
    expect(() => validateForecast(raw, freshRunTime, freshTargetDay, "2026-12-19"))
      .toThrow("Inadequate forecast coverage");
  });

  const rejections: readonly [string, (raw: LivePoint[]) => void][] = [
    ["a gap before the tail", raw => clearHours(raw, 60)],
    ["a mixed site in the tail", raw => { raw[1]!.hourly.temperature_2m[100] = 5; }],
    ["a non-contiguous tail", raw => {
      for (const point of raw) {
        point.hourly.temperature_2m[100] = 1;
        point.hourly.snowfall[100] = 0.1;
        point.hourly.wind_gusts_10m[100] = 10;
      }
    }],
    ["inadequate coverage", raw => clearHours(raw, 72, 119)],
    ["a negative gust", raw => { raw[0]!.hourly.wind_gusts_10m[40] = -1; }],
    ["wrong units", raw => { raw[0]!.hourly_units.snowfall = "inches"; }],
    ["wrong timestamp", raw => { raw[0]!.hourly.time[60] = raw[0]!.hourly.time[61]!; }],
    ["wrong checkpoint order", raw => { raw[2]!.location_id = 1; }]
  ];
  it.each(rejections)("rejects fresh forecasts with %s", (_name, mutate) => {
    const raw = freshForecast();
    mutate(raw);
    expect(() => validateForecast(raw, freshRunTime, freshTargetDay, "2026-12-19")).toThrow();
  });
});

describe("immutable storage and publication", () => {
  it("backfills missing cycles only, ordered nearest first", () => {
    expect(missingCycles(REPLAY_TIMES[2], [])).toEqual([REPLAY_TIMES[1],runTimeUtc]);
    expect(missingCycles(REPLAY_TIMES[2], [runTimeUtc])).toEqual([REPLAY_TIMES[1]]);
    expect(missingCycles(REPLAY_TIMES[2], REPLAY_TIMES)).toEqual([]);
  });
  const live = { ...base, startedAt: "2026-12-07T06:01:00Z", request: Trigger.parse({ mode: "LIVE" }) };
  const times = REPLAY_TIMES.map(t => t.slice(0, 16));
  it.each([0, 1, 2])("fetches a pinned cycle and missing predecessors with %i already stored", async stored => {
    const send = intercept(db);
    const candidates = [REPLAY_TIMES[1], REPLAY_TIMES[0]];
    const rawKey = (time:string) => "snapshots/LIVE/suite/" + time + ".json";
    const present = new Map(candidates.slice(0,stored).map(time => [
      rawKey(time), replayRaw((REPLAY_TIMES.indexOf(time) + 1) as 1|2|3)
    ]));
    const store = intercept(s3).mockImplementation(async command => {
      if (command.constructor.name === "ListObjectsV2Command") {
        const key = String(command.input.Prefix);
        return { Contents: present.has(key) ? [{ Key:key }] : [] };
      }
      if (command.constructor.name === "GetObjectCommand") {
        const key = String(command.input.Key);
        expect(present.has(key)).toBe(true);
        return object(present.get(key));
      }
      if (command.constructor.name === "PutObjectCommand") return {};
      throw new Error("Unexpected S3 request");
    });
    const requested: string[] = [];
    vi.stubGlobal("fetch", async (url: URL) => {
      expect(url.hostname).toBe("single-runs-api.open-meteo.com");
      expect(url.searchParams.get("models")).toBe("ecmwf_ifs");
      expect(url.searchParams.get("hourly")).toBe("temperature_2m,snowfall,wind_gusts_10m");
      expect(url.searchParams.get("forecast_days")).toBe("5");
      const time = url.searchParams.get("run")!;
      requested.push(time);
      const raw = structuredClone(replayRaw((times.indexOf(time) + 1) as 1|2|3)) as
        {hourly:Record<string,(string|number|null)[]>}[];
      for (const point of raw) for (const values of Object.values(point.hourly)) values.splice(120);
      return Response.json(raw);
    });
    const result = await fetchRun(live);
    expect(requested).toEqual([times[2], ...candidates.slice(stored).map(time => time.slice(0,16))]);
    expect(store.mock.calls.map(([command]) => command.constructor.name)).toEqual([
      "ListObjectsV2Command", "ListObjectsV2Command", ...Array<string>(stored).fill("GetObjectCommand")
    ]);
    const archived = await archive(result);
    if (!("backfill" in archived)) throw new Error("Expected archived predecessor references");
    expect(archived.backfill.slice().sort()).toEqual([...candidates].sort());
    expect(store.mock.calls.filter(([command]) => command.constructor.name === "PutObjectCommand")).toHaveLength(3-stored);
    expect(send).not.toHaveBeenCalled();
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(256 * 1024);
  });

  it("rejects a missing last gust on the target day even when the preceding day is complete", async () => {
    const raw = structuredClone(replayRaw(3)) as { hourly: { wind_gusts_10m: (number|null)[] } }[];
    raw[0]!.hourly.wind_gusts_10m[36] = null;
    await expect(fetchOpenMeteo(REPLAY_TIMES[2], async () => Response.json(raw), "2026-12-08"))
      .rejects.toMatchObject({ name: "InvalidForecastError" });
  });

  it("cannot publish a partial LIVE comparison even with an incomplete archive payload", async () => {
    const send = intercept(db).mockResolvedValueOnce({});
    intercept(s3).mockResolvedValueOnce(object(replayRaw(3)));
    await expect(publish({ ...live, runTimeUtc: REPLAY_TIMES[2], s3RawKey }))
      .rejects.toThrow("Incomplete LIVE comparison");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("repairs an incomplete current cycle without rewriting LATEST or clearing stale metadata", async () => {
    const time = REPLAY_TIMES[2];
    const partial = { ...computeSuite("LIVE", { runTimeUtc:time, raw:replayRaw(3) }),
      isStale:true, staleReason:"429", s3RawKey:"current" };
    const send = intercept(db).mockResolvedValueOnce({ Item:partial }).mockResolvedValueOnce({})
      .mockResolvedValueOnce({ Items:[partial] }).mockResolvedValueOnce({});
    intercept(s3).mockResolvedValueOnce(object(replayRaw(3))).mockResolvedValueOnce(object(replayRaw(2)))
      .mockResolvedValueOnce(object(replayRaw(1))).mockResolvedValue({});
    await expect(publish({ ...live, runTimeUtc:time, s3RawKey:"current", backfill:REPLAY_TIMES.slice(0,2) }))
      .resolves.toMatchObject({ status:"BACKFILLED" });
    const writes = send.mock.calls[3]![0].input.TransactItems as { Put:{ Item:{ SK:string }, ConditionExpression:string } }[];
    expect(writes.map(w=>w.Put.Item.SK)).toEqual(["RUN#"+runTimeUtc, "RUN#"+REPLAY_TIMES[1], "COMPARISON#"+time]);
    expect(writes.every(w=>w.Put.ConditionExpression==="attribute_not_exists(PK)")).toBe(true);
    send.mockResolvedValueOnce({ Item:partial }).mockResolvedValueOnce({ Item:writes[2]!.Put.Item })
      .mockResolvedValueOnce({ Items:[partial, writes[1]!.Put.Item, writes[0]!.Put.Item] });
    const response = await route("GET /v1/corridor/latest", {mode:"LIVE"}, "");
    const { latest, status } = JSON.parse(response.body);
    expect(status).toBe("STALE_LKG");
    expect(latest).toMatchObject({ runTimeUtc:time, isStale:true, reason:"SUB-ZERO", staleReason:"429",
      comparisonRuns:REPLAY_TIMES.map(t=>({runTimeUtc:t})) });
  });

  it("publishes a three-cycle cold start atomically, aligned to the same morning", async () => {
    vi.stubEnv("AWS_REGION", "ap-south-1");
    vi.stubEnv("AWS_REGION", "ap-south-1");
    const send = intercept(db).mockResolvedValueOnce({}).mockResolvedValueOnce({});
    intercept(s3).mockResolvedValueOnce(object(replayRaw(3)))
      .mockResolvedValueOnce(object(replayRaw(2))).mockResolvedValueOnce(object(replayRaw(1)))
      .mockResolvedValue({});
    await publish({ ...input, request: Trigger.parse({mode:"LIVE"}), runTimeUtc: REPLAY_TIMES[2],
      backfill: [runTimeUtc, REPLAY_TIMES[1]] });
    const writes = send.mock.calls[1]![0].input.TransactItems;
    expect(writes).toMatchObject([
      {Put: {Item:{ SK:"LATEST", comparisonRuns: REPLAY_TIMES.map(time =>
        ({runTimeUtc:time, windowDate:"2026-12-07"})) }}},
      {Put: {Item:{ SK:"RUN#" + REPLAY_TIMES[2] }}},
      {Put: {Item:{ SK:"RUN#" + runTimeUtc, backfilled:true }}},
      {Put: {Item:{ SK:"RUN#" + REPLAY_TIMES[1], backfilled:true }}}
    ]);
  });
  it("publishes fenced dated heads for each target day with per-run evaluations", async () => {
    vi.stubEnv("AWS_REGION", "ap-south-1");
    const send = intercept(db).mockResolvedValueOnce({}).mockResolvedValueOnce({});
    intercept(s3).mockResolvedValueOnce(object(replayRaw(3))).mockResolvedValueOnce(object(replayRaw(2)))
      .mockResolvedValueOnce(object(replayRaw(1))).mockResolvedValue({});
    const date = "2026-12-07";
    await publish({ ...input, request: Trigger.parse({mode:"LIVE"}), runTimeUtc:REPLAY_TIMES[2],
      targetDate:date, backfill:[runTimeUtc,REPLAY_TIMES[1]] });
    const writes = send.mock.calls[1]![0].input.TransactItems as Array<{Put:{Item:Record<string,unknown>;ConditionExpression?:string}}>;
    const dated = writes.filter(w => w.Put.Item.targetDate === date);
    expect(dated).toHaveLength(2);
    expect(dated.map(w => w.Put.Item.SK)).toEqual(["LATEST", "RUN#" + REPLAY_TIMES[2]]);
    expect(dated[0]!.Put.Item.PK).toContain("#DATE#" + date);
    expect(dated[0]!.Put.ConditionExpression).toContain(FENCE);
    expect((writes[0]!.Put.Item.runEvaluations as unknown[]).length).toBeGreaterThan(0);
  });
  it("reads dated LIVE head and rejects invalid dates before DynamoDB", async () => {
    const sample = {...computeSuite("LIVE",{raw:replayRaw(1),runTimeUtc:REPLAY_TIMES[0]}), runEvaluations:[]};
    const send = intercept(db).mockResolvedValueOnce({Item:sample})
      .mockResolvedValueOnce({Items:[]});
    expect((await route("GET /v1/corridor",{mode:"LIVE",date:"2026-12-07"},"")).statusCode).toBe(200);
    expect((send.mock.calls[0]![0].input.Key as {PK:string}).PK).toContain("#DATE#2026-12-07");
    expect((await route("GET /v1/corridor",{mode:"LIVE",date:"2026-02-30"},"")).statusCode).toBe(400);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it.each(["missing", "units", "coordinates", "nonfinite", "timestamps"])("quarantines malformed upstream %s without publishing", async fault => {
    const raw = structuredClone(replayRaw(3)) as Array<{latitude:number;hourly_units:{snowfall:string};hourly:{temperature_2m:number[];time:string[]}}>;
    if (fault === "missing") raw.pop();
    if (fault === "units") raw[0]!.hourly_units.snowfall = "inches";
    if (fault === "coordinates") raw[0]!.latitude = 0;
    if (fault === "nonfinite") raw[0]!.hourly.temperature_2m[1] = Number.NaN;
    if (fault === "timestamps") raw[0]!.hourly.time[1] = raw[0]!.hourly.time[0]!;
    const store = intercept(s3).mockResolvedValue({});
    await expect(fetchOpenMeteo(runTimeUtc, async () => new Response(JSON.stringify(raw)), undefined,
      {attemptedAt:"2026-12-18T01:00:00.000Z",executionArn})).rejects.toMatchObject({name:"InvalidForecastError"});
    expect(store).toHaveBeenCalledTimes(1);
    expect(store.mock.calls[0]![0].input.Key).toMatch(/^quarantine\//);
    expect(store.mock.calls[0]![0].input.Body).toBeDefined();
  });
  it("preserves the prior head when Step Functions catches a quarantined schema drift", async () => {
    const send = intercept(db);
    const key = "quarantine/2026-12-18T01:00:00.000Z-" + "a".repeat(64) + ".json";
    await expect(stale({ ...base, request:Trigger.parse({mode:"LIVE"}), failure:{Error:"InvalidForecastError",Cause:JSON.stringify({errorMessage:key})} }))
      .resolves.toMatchObject({status:"LKG_PRESERVED",precedingOutcome:"QUARANTINED_SCHEMA_DRIFT",quarantineKey:key});
    expect(send).not.toHaveBeenCalled();
  });
  it("keeps duplicate raw archives immutable and discards payloads after archive", async () => {
    const send = intercept(s3).mockRejectedValueOnce(failure("PreconditionFailed"));
    const result = await archive(await fetchRun(base));
    expect(result).toMatchObject({ status: "ALREADY_ARCHIVED", s3RawKey });
    expect(result).not.toHaveProperty("raw");
    expect(send.mock.calls[0]![0].input).toMatchObject({ Key: s3RawKey, IfNoneMatch: "*" });
  });

  it("stages the diff then commits latest and unique history together", async () => {
    const store = intercept(s3).mockResolvedValueOnce(object(replayRaw(1))).mockResolvedValueOnce({});
    const send = intercept(db).mockResolvedValueOnce({}).mockResolvedValueOnce({});
    await expect(publish(input)).resolves.toMatchObject({ status: "PUBLISHED", signal: "CAUTION" });
    expect(store.mock.calls[1]![0].input).toMatchObject({ IfNoneMatch: "*" });
    expect(store.mock.invocationCallOrder[1]).toBeLessThan(send.mock.invocationCallOrder[1]!);
    const item = { PK: partition("REPLAY"), runTimeUtc, isStale: false, s3RawKey };
    expect(send.mock.calls[1]![0].input.TransactItems).toMatchObject([
      { Put: { Item: { ...item, SK: "LATEST" }, ConditionExpression: expect.stringContaining(FENCE) } },
      { Put: { Item: { ...item, SK: "RUN#" + runTimeUtc }, ConditionExpression: "attribute_not_exists(PK)" } }
    ]);
  });

  it("recovers from a stale predecessor with a newer verified run", async () => {
    const old = { isStale: true, runTimeUtc, s3RawKey };
    const send = intercept(db).mockResolvedValueOnce({ Item: old })
      .mockResolvedValueOnce({ Items: [old] }).mockResolvedValueOnce({});
    intercept(s3).mockResolvedValueOnce(object(replayRaw(2)))
      .mockResolvedValueOnce(object(replayRaw(1))).mockResolvedValueOnce({});
    const newer = { ...input, request: Trigger.parse({mode: "REPLAY", runStep: 2}),
      runTimeUtc: REPLAY_TIMES[1], s3RawKey: "second.json" };
    await expect(publish(newer)).resolves.toMatchObject({ status: "PUBLISHED", signal: "HOLD" });
    expect(send.mock.calls[2]![0].input.TransactItems).toEqual([
      expect.objectContaining({ Put: expect.objectContaining({
        Item: expect.objectContaining({ isStale: false, staleReason: null, previousRunTimeUtc: runTimeUtc }),
        ExpressionAttributeValues: { ":observed": runTimeUtc, ":newRunTimeUtc": newer.runTimeUtc }
      }) }), expect.anything()
    ]);
  });

  it.each(REPLAY_TIMES)("requires an actual conditional rejection when head is %s", async head => {
    const send = intercept(db).mockResolvedValueOnce({ Item: { runTimeUtc: head } })
      .mockRejectedValueOnce(failure("ConditionalCheckFailedException"));
    const store = intercept(s3);
    await expect(publish(input)).resolves.toMatchObject({
      status: "REJECTED_OUT_OF_ORDER", errorCode: "ConditionalCheckFailedException",
      attemptedRunTimeUtc: runTimeUtc, currentRunTimeUtc: head
    });
    expect(send.mock.calls[1]![0].input).toMatchObject({ ConditionExpression: FENCE });
    expect(store).not.toHaveBeenCalled();
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("STALE_RUN_REJECTED"));
  });

  it("does not turn an IAM failure into proof of a fence", async () => {
    intercept(db).mockResolvedValueOnce({ Item: { runTimeUtc } })
      .mockRejectedValueOnce(failure("AccessDeniedException"));
    await expect(publish(input)).rejects.toMatchObject({ name: "AccessDeniedException" });
  });

  it("reports a concurrent race loser only after the same-cycle head rejects its conditional write",async()=>{
    const replayId = "623ec638-10ac-4146-ae1b-34ddc24617f4";
    const send = intercept(db).mockResolvedValueOnce({})
      .mockRejectedValueOnce(failure("TransactionCanceledException"))
      .mockResolvedValueOnce({Item:{runTimeUtc}})
      .mockRejectedValueOnce(failure("ConditionalCheckFailedException"));
    intercept(s3).mockResolvedValueOnce(object(replayRaw(1))).mockResolvedValueOnce({});
    await expect(publish({...input,request:Trigger.parse({mode:"REPLAY",replayId,race:true})}))
      .resolves.toMatchObject({status:"REJECTED_CONCURRENT_HEAD",errorCode:"ConditionalCheckFailedException"});
    expect(send.mock.calls[3]![0].input).toMatchObject({Key:latestKey("REPLAY",replayId),ConditionExpression:FENCE});
  });

  it("retries computation if the transaction lost its observed predecessor", async () => {
    intercept(db).mockResolvedValueOnce({}).mockRejectedValueOnce(failure("TransactionCanceledException"))
      .mockResolvedValueOnce({ Item: { runTimeUtc, comparisonRuns: REPLAY_TIMES.map(time => ({ runTimeUtc: time })) } });
    intercept(s3).mockResolvedValueOnce(object(replayRaw(3))).mockResolvedValueOnce(object(replayRaw(2)))
      .mockResolvedValueOnce(object(replayRaw(1))).mockResolvedValue({});
    await expect(publish({ ...input, runTimeUtc: REPLAY_TIMES[2], backfill: REPLAY_TIMES.slice(0, 2),
      request: Trigger.parse({ mode: "LIVE" }) }))
      .rejects.toMatchObject({ name: "PublicationConflict" });
  });
});

describe("HTTP contract", () => {
  it("uses an expiring conditional cooldown keyed by a digest of the caller IP",async()=>{
    const send = intercept(db).mockResolvedValueOnce({}).mockRejectedValueOnce(failure("ConditionalCheckFailedException"));
    const ip = "192.0.2.91";
    await enforceCooldown("INGEST",ip,100_000);
    await expect(enforceCooldown("INGEST",ip,101_000)).rejects.toBeInstanceOf(CooldownError);
    expect(send.mock.calls[0]![0].input).toMatchObject({
      Key:{PK:expect.stringMatching(/^COOLDOWN#INGEST#[a-f0-9]{64}$/),SK:"LIMIT"},
      ConditionExpression:"attribute_not_exists(allowedAt) OR allowedAt <= :now",
      ExpressionAttributeValues:{":now":100,":next":110}
    });
    expect(send.mock.calls[1]![0].input.Key).toEqual(send.mock.calls[0]![0].input.Key);
  });
  it("serves the original reason until all replacement replay steps are committed",async()=>{
    const frames=REPLAY_TIMES.map((runTimeUtc,i)=>({raw:structuredClone(replayRaw((i+1) as 1|2|3)),runTimeUtc}));
    const original=computeSuite("REPLAY",frames[2]!,frames.slice(0,2));
    const legacy=JSON.parse(JSON.stringify(original,(k,v)=>k==="evidence"?undefined:v));
    legacy.reason=legacy.windows[0].reason="VOLATILE FLIP";
    const pending=computeSuite("REPLAY",frames[0]!);
    const send=intercept(db).mockResolvedValueOnce({Item:pending}).mockResolvedValueOnce({Item:legacy})
      .mockResolvedValueOnce({Items:[legacy]});
    const answer=JSON.parse((await route("GET /v1/corridor/latest",{mode:"REPLAY"},"")).body);
    expect(answer.latest.reason).toBe("VOLATILE FLIP");
    expect(answer.latest.windows[0].reason).toBe("VOLATILE FLIP");
    expect(answer.runs[0].reason).toBe("VOLATILE FLIP");
    expect(send.mock.calls[0]![0].input.Key).not.toEqual(send.mock.calls[1]![0].input.Key);
    expect(send.mock.calls[2]![0].input.ExpressionAttributeValues).toMatchObject({":pk":"CORRIDOR#MANALI_SISSU#SUITE#MODE#REPLAY"});
  });
  it("adds flags to pre-upgrade history and all selected windows without writing to storage", async () => {
    const suite = computeSuite("REPLAY", { raw:structuredClone(replayRaw(3)), runTimeUtc:REPLAY_TIMES[2] });
    const legacy = JSON.parse(JSON.stringify(suite, (key, value) => ["blackIceRisk","evidence"].includes(key) ? undefined : value));
    const send = intercept(db).mockResolvedValueOnce({}).mockResolvedValueOnce({ Item:legacy }).mockResolvedValueOnce({ Items:[legacy] });
    const result = await route("GET /v1/corridor/latest", {mode:"REPLAY"}, "");
    const { latest, runs } = JSON.parse(result.body);
    // Compare the HTTP representation. JSON serializes the fixture's -0°C as 0°C.
    const expected = JSON.parse(JSON.stringify(suite,(key,v)=>key==="evidence" ? undefined : v));
    expect(latest.windows).toEqual(expected.windows);
    expect(latest.checkpoints).toEqual(expected.checkpoints);
    expect(runs[0].comparisonRuns).toEqual(expected.comparisonRuns);
    expect(send).toHaveBeenCalledTimes(3);
    expect(legacy.checkpoints[4]).not.toHaveProperty("blackIceRisk");
  });

  it("bounds audio parameters and restricts the artifact key grammar", async () => {
    const store = intercept(s3);
    for (const key of ["audio/test.mp3", "site/index.html", "snapshots/../site/index.html",
      "diffs/LIVE/suite/%2e%2e/private.json", "snapshots/LIVE/suite/test.json"]) {
      expect((await route("GET /v1/artifact",{key},"")).statusCode).toBe(400);
    }
    expect((await route("GET /v1/brief/audio",{mode:"LIVE",lang:"en",vehicle:"truck"},"")).statusCode).toBe(400);
    expect((await route("GET /v1/brief/audio",{mode:"LIVE",lang:"es"},"")).statusCode).toBe(400);
    expect((await route("GET /v1/brief/audio",{mode:"LIVE",lang:"hi",window:"../"},"")).statusCode).toBe(400);
    expect(store).not.toHaveBeenCalled();
  });
  it("serves only the committed object for the requested run and mode", async () => {
    const path = "GET /v1/corridor/artifact";
    const query = { mode: "REPLAY", runTimeUtc, kind: "snapshot", key: "site/index.html" };
    intercept(db).mockResolvedValue({ Item: { runTimeUtc, s3RawKey } });
    const store = intercept(s3).mockResolvedValueOnce(object(replayRaw(1)));
    expect((await route(path, {...query, kind: "unknown"}, "")).statusCode).toBe(400);
    expect((await route(path, {...query, runTimeUtc: REPLAY_TIMES[1]}, "")).statusCode).toBe(409);
    expect(store).not.toHaveBeenCalled();
    const result = await route(path, query, "");
    expect(JSON.parse(result.body).artifact).toEqual(replayRaw(1));
    expect(store.mock.calls[0]![0].input.Key).toBe(s3RawKey);
  });
  it("stores isolated replay diffs under the session prefix and retrieves only the committed key", async () => {
    const replayId = "123e4567-e89b-42d3-a456-426614174000";
    const raw = replayRaw(1) as Array<unknown>;
    const sendRaw = intercept(s3).mockResolvedValue({Body:{transformToString:async()=>JSON.stringify(raw)}});
    const sendDb = intercept(db).mockResolvedValue({Item:undefined,Items:[]});
    await publish({...input,request:{...request,replayId}} as never);
    const expectedPrefix = `diffs/replay-sessions/${replayId}/REPLAY/`;
    expect(sendRaw.mock.calls.at(-1)![0].input.Key).toMatch(new RegExp(`^${expectedPrefix.replaceAll("/","\\/")}.*\\.json$`));
    const latestItem = sendDb.mock.calls.flatMap(call => (call[0].input.TransactItems as Array<{Put?:{Item?:Record<string,unknown>}}> | undefined) ?? [])
      .map(item=>item.Put?.Item).find(item=>item?.SK === "LATEST");
    expect(latestItem?.s3DiffKey).toEqual(expect.stringMatching(new RegExp(`^${expectedPrefix.replaceAll("/","\\/")}.*\\.json$`)));
    sendDb.mockReset().mockResolvedValue({Item:{runTimeUtc,s3DiffKey:latestItem?.s3DiffKey,s3RawKey}});
    sendRaw.mockReset().mockResolvedValueOnce(object({committed:true}));
    const result=await route("GET /v1/corridor/artifact",{mode:"REPLAY",replayId,kind:"diff",runTimeUtc},"");
    expect(result.statusCode).toBe(200);
    expect(sendDb.mock.calls[0]![0].input.Key).toEqual(latestKey("REPLAY",replayId));
    expect(sendRaw.mock.calls[0]![0].input.Key).toBe(latestItem?.s3DiffKey);
  });
  it("lists all supported modes on an invalid latest request", async () => {
    const response = await route("GET /v1/corridor/latest", {mode:"BAD"}, "");
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).error).toBe("Expected mode LIVE, REPLAY, or WHIPSAW");
  });

  it.each(["429","TIMEOUT"])("requires an isolated REPLAY session for %s", async injectFault => {
    const replayId = "877a7d79-77cc-492f-9de9-ae51968eab76";
    const send = intercept(sfn).mockResolvedValueOnce({ executionArn });
    const start = (mode:string) => route("POST /v1/ingest/trigger", {},
      JSON.stringify({ mode, replayId, injectFault }));
    expect((await start("WHIPSAW")).statusCode).toBe(400);
    expect((await start("LIVE")).statusCode).toBe(400);
    expect(send).not.toHaveBeenCalled();
    expect((await start("REPLAY")).statusCode).toBe(202);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps injected errors out of LIVE and isolates repeated replay histories", async () => {
    const replayId = "877a7d79-77cc-492f-9de9-ae51968eab76";
    const send = intercept(sfn);
    const read = intercept(db).mockResolvedValueOnce({});
    const start = await route("POST /v1/ingest/trigger", {}, '{"mode":"LIVE","injectFault":"429"}');
    expect(start.statusCode).toBe(400);
    expect((await route("POST /v1/ingest/trigger", {}, '{"mode":"REPLAY","injectFault":"429"}')).statusCode).toBe(400);
    expect(send).not.toHaveBeenCalled();
    const path = "GET /v1/corridor/latest";
    expect((await route(path, { mode: "LIVE", replayId }, "")).statusCode).toBe(400);
    expect((await route(path, { mode: "REPLAY", replayId }, "")).statusCode).toBe(200);
    expect(read.mock.calls[0]![0].input.Key).toEqual({ PK: partition("REPLAY",replayId), SK: "LATEST" });
  });
  it("limits status reads to this workflow and refuses forged inputs", async () => {
    const send = intercept(sfn);
    expect((await route("GET /v1/ingest/status", { executionArn: executionArn + ":other" }, "")).statusCode).toBe(400);
    expect((await route("POST /v1/ingest/trigger", {}, '{"mode":"LIVE","runStep":2}')).statusCode).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });
  it("starts both race executions with the same isolated replay input", async () => {
    vi.stubEnv("MACHINE_ARN", machine);
    intercept(db).mockResolvedValueOnce({});
    const send = intercept(sfn).mockResolvedValueOnce({executionArn:executionArn + ":a"})
      .mockResolvedValueOnce({executionArn:executionArn + ":b"});
    const replayId="877a7d79-77cc-492f-9de9-ae51968eab76";
    const result=await route("POST /v1/ingest/trigger",{},JSON.stringify({mode:"REPLAY",replayId,race:true}));
    const body=JSON.parse(result.body);
    expect(body.executions.map((x:{executionArn:string})=>x.executionArn)).toEqual([executionArn+":a",executionArn+":b"]);
    expect(send.mock.calls.map(c=>JSON.parse(String((c[0].input as Record<string,unknown>).input)))).toEqual([
      {mode:"REPLAY",replayId,race:true,injectFault:"NONE",simulateOutOfOrder:false,runStep:1},
      {mode:"REPLAY",replayId,race:true,injectFault:"NONE",simulateOutOfOrder:false,runStep:1}
    ]);
  });
  it("accepts asynchronous triggers and exposes real status fields", async () => {
    intercept(sfn).mockResolvedValueOnce({ executionArn })
      .mockResolvedValueOnce({ status: "SUCCEEDED", output: '{"status":"PUBLISHED"}' })
      .mockResolvedValueOnce({ events: [
        { lambdaFunctionFailedEventDetails: { error: "UpstreamTimeoutError" } },
        ...["FetchForecast", "Prepare"].map(name => ({ stateEnteredEventDetails: { name } }))
      ] });
    const start = await route("POST /v1/ingest/trigger", {}, JSON.stringify(request));
    expect(start.statusCode).toBe(202);
    expect(JSON.parse(start.body)).toMatchObject({ executionArn });
    const status = await route("GET /v1/ingest/status", { executionArn }, "");
    expect(JSON.parse(status.body)).toMatchObject({ status: "SUCCEEDED", steps: ["Prepare", "FetchForecast"],
      failures: ["UpstreamTimeoutError"], output: { status: "PUBLISHED" } });
  });
});

describe("time-gated speech",()=>{
  it.each(["2026-12-10T00:00:00Z","2026-12-10T03:00:00Z","2026-12-10T18:30:00Z"])(
    "refuses started or elapsed Live audio at %s before any cache access",async now=>{
      vi.useFakeTimers();
      vi.setSystemTime(new Date(now));
      const suite=computeSuite("REPLAY",{raw:structuredClone(replayRaw(3)),runTimeUtc:REPLAY_TIMES[2]});
      const head={...suite,mode:"LIVE",windows:suite.windows.map(w=>({...w,mode:"LIVE"}))};
      intercept(db).mockResolvedValueOnce({Item:head}).mockResolvedValueOnce({});
      const store=intercept(s3);
      const result=await route("GET /v1/brief/audio",{mode:"LIVE",lang:"en"},"");
      expect(result.statusCode).toBe(409);
      expect(result.body).toContain("upcoming");
      expect(store).not.toHaveBeenCalled();
    });
});
