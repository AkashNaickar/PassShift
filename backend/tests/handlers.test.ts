import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeSuite, FENCE, partition, REPLAY_TIMES, Trigger } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";
import { db } from "../src/lib/dynamo";
import { s3 } from "../src/lib/s3";
import { fetchOpenMeteo } from "../src/lib/openMeteo";
import { handler as fetchRun, missingCycles } from "../src/handlers/fetchForecast";
import { handler as archive } from "../src/handlers/archiveSnapshot";
import { publish } from "../src/handlers/computeAndPublish";
import { handler as stale } from "../src/handlers/markStaleLkg";
import { route, sfn } from "../src/handlers/api";
import workflow from "../../statemachine/ingest.asl.json";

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
    for (let i = 0; i < 2; i++) send.mockResolvedValueOnce(i < stored ? { Item: { PK: "present" } } : {});
    const requested: string[] = [];
    vi.stubGlobal("fetch", async (url: URL) => {
      expect(url.hostname).toBe("single-runs-api.open-meteo.com");
      expect(url.searchParams.get("models")).toBe("ecmwf_ifs");
      expect(url.searchParams.get("hourly")).toBe("temperature_2m,snowfall,wind_gusts_10m");
      const time = url.searchParams.get("run")!;
      requested.push(time);
      return Response.json(replayRaw((times.indexOf(time) + 1) as 1|2|3));
    });
    const result = await fetchRun(live);
    expect(requested).toEqual([times[2], ...[times[1], times[0]].slice(stored)]);
    const store = intercept(s3).mockResolvedValue({});
    const archived = await archive(result);
    expect(archived).toMatchObject({ backfill:REPLAY_TIMES.slice(0, 2-stored).reverse() });
    expect(store).toHaveBeenCalledTimes(3-stored);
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
  it("serves the original reason until all replacement replay steps are committed",async()=>{
    const frames=REPLAY_TIMES.map((runTimeUtc,i)=>({raw:replayRaw((i+1) as 1|2|3),runTimeUtc}));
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
    const suite = computeSuite("REPLAY", { raw:replayRaw(3), runTimeUtc:REPLAY_TIMES[2] });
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
      const suite=computeSuite("REPLAY",{raw:replayRaw(3),runTimeUtc:REPLAY_TIMES[2]});
      const head={...suite,mode:"LIVE",windows:suite.windows.map(w=>({...w,mode:"LIVE"}))};
      intercept(db).mockResolvedValueOnce({Item:head}).mockResolvedValueOnce({});
      const store=intercept(s3);
      const result=await route("GET /v1/brief/audio",{mode:"LIVE",lang:"en"},"");
      expect(result.statusCode).toBe(409);
      expect(result.body).toContain("upcoming");
      expect(store).not.toHaveBeenCalled();
    });
});
