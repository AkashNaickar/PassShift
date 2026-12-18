import { isoTime, istDate, liveRun, rawKey, replayTimes, RUN_MS, Trigger, windowFor } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";
import { latest } from "../lib/dynamo";
import { emitMetric, traced, type Workflow } from "../lib/logger";
import { fetchOpenMeteo, InvalidForecastError, validateForecast, UpstreamRateLimitError, UpstreamTimeoutError } from "../lib/openMeteo";
import { rawArchiveExists, readJson } from "../lib/s3";

export function missingCycles(time: string, known: readonly string[]) {
  return [1, 2].map(n => isoTime(Date.parse(time) - n * RUN_MS)).filter(t => !known.includes(t));
}

async function fetchForecast(event:Workflow) {
  const request = Trigger.parse(event.request);
  const input = { ...event, request, startedAt: new Date(event.startedAt).toISOString() };
  if (request.injectFault === "429") throw new UpstreamRateLimitError("Injected 429");
  if (request.injectFault === "TIMEOUT") throw new UpstreamTimeoutError("Injected timeout");

  if (request.simulateOutOfOrder) {
    const current = await latest(request.mode, request.replayId);
    if (!current) throw new Error("Publish a baseline before the fence test");
    const runTimeUtc = current.previousRunTimeUtc ?? isoTime(Date.parse(current.runTimeUtc) - RUN_MS);
    // The proof exercises the real fence without inventing a weather observation.
    return { ...input, runTimeUtc, status: "FENCE_PROBE" };
  }

  const step = request.runStep ?? 1;
  const runTimeUtc = request.mode !== "LIVE" ? replayTimes(request.mode)[step - 1]! : liveRun(Date.parse(input.startedAt));
  const targetDate = istDate(Date.parse(input.startedAt));
  const quarantine = { attemptedAt: input.startedAt, executionArn: event.executionArn, firstDate:targetDate };
  const raw = request.mode !== "LIVE" ? replayRaw(step, request.mode) :
    await fetchOpenMeteo(runTimeUtc,fetch,windowFor("LIVE",runTimeUtc),quarantine);
  if (request.mode !== "LIVE") return { ...input, status: "FETCHED", runTimeUtc, raw };
  const day = windowFor("LIVE", runTimeUtc);
  // S3 is the immutable source for predecessor data, including archives staged before a failed publish.
  const attempts = await Promise.allSettled(missingCycles(runTimeUtc, []).map(async time => {
    const key = rawKey("LIVE",time);
    if (process.env.BUCKET_NAME && await rawArchiveExists(key)) {
      validateForecast(await readJson(key),time,day,undefined,true);
      return {time};
    }
    return {time,raw:await fetchOpenMeteo(time,fetch,day,{
      attemptedAt:quarantine.attemptedAt,executionArn:quarantine.executionArn
    })};
  }));
  // Finish both quarantine writes before returning a failed task to Step Functions.
  const failures = attempts.filter(result => result.status === "rejected");
  if (failures.length) throw (failures.find(result => result.reason instanceof InvalidForecastError &&
    result.reason.quarantineKey) ?? failures[0]!).reason;
  const predecessors = attempts.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
  const archive = predecessors.filter((entry):entry is {time:string;raw:unknown} => "raw" in entry);
  const archivedCycles = predecessors.filter(entry => !("raw" in entry)).map(entry => entry.time);
  return { ...input, status: "FETCHED", runTimeUtc, targetDate, raw, archive, archivedCycles };
}

export const handler = traced("FETCH_FORECAST", async (event:Workflow) => {
  try {
    return await fetchForecast(event);
  } catch (error) {
    // MaxAttempts on the FetchForecast retry policy counts retries after the initial call.
    if (error instanceof UpstreamRateLimitError && event.request.mode === "LIVE" &&
        event.request.injectFault !== "429" && (event.retryCount ?? 0) < 2)
      emitMetric("Upstream429Retries",1,"Count",{service:"open_meteo"});
    throw error;
  }
});
