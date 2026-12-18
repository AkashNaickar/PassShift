import { isoTime, liveRun, replayTimes, RUN_MS, Trigger, windowFor } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";
import { hasLiveRun, latest } from "../lib/dynamo";
import { traced, type Workflow } from "../lib/logger";
import { fetchOpenMeteo, UpstreamRateLimitError, UpstreamTimeoutError } from "../lib/openMeteo";

export function missingCycles(time: string, known: readonly string[]) {
  return [1, 2].map(n => isoTime(Date.parse(time) - n * RUN_MS)).filter(t => !known.includes(t));
}

export const handler = traced("FETCH_FORECAST", async (event: Workflow) => {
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
  const raw = request.mode !== "LIVE" ? replayRaw(step, request.mode) : await fetchOpenMeteo(runTimeUtc);
  if (request.mode !== "LIVE") return { ...input, status: "FETCHED", runTimeUtc, raw };
  // Check actual committed RUN rows, including retries of a partially populated cycle.
  const candidates = missingCycles(runTimeUtc, []);
  const stored = process.env.TABLE_NAME ? await Promise.all(candidates.map(hasLiveRun)) : [];
  const missing = missingCycles(runTimeUtc, candidates.filter((_, i) => stored[i]));
  const day = windowFor("LIVE", runTimeUtc);
  // Validate each predecessor for the target day, including the 00Z -> 06Z rollover.
  const archive = await Promise.all(missing.map(async time => ({
    time, raw: await fetchOpenMeteo(time, fetch, day)
  })));
  return { ...input, status: "FETCHED", runTimeUtc, raw, archive };
});
