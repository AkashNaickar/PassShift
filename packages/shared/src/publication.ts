import { RunTime, type Mode } from "./schema";
import type { CorridorDiff } from "./diff";
import { RULES_VERSION } from "./decision";

// The canonical LIVE and REPLAY partitions are permanent. An optional demo session
// starts with an empty head, so replaying never rewinds a shared monotonic fence.
const prefix = "CORRIDOR#MANALI_SISSU#SUITE#MODE#";
export const legacyPartition = (mode:Mode) => prefix + mode;
export function partition(mode:Mode, replayId?:string) {
  if (mode === "LIVE") return legacyPartition(mode);
  if (replayId) return prefix + "FAULT_TEST#" + mode + "#" + replayId;
  return legacyPartition(mode) + "#RULES#" + RULES_VERSION;
}

export const rawKey = (mode: Mode, time: string) => "snapshots/" + mode + "/suite/" + time + ".json";
export const diffKey = (mode: Mode, time: string) => "diffs/" + mode + "/suite/" + time + ".json";
export const FENCE = "attribute_not_exists(runTimeUtc) OR runTimeUtc < :newRunTimeUtc";
export const RUN_ONCE = "attribute_not_exists(PK)";

export function canPublish(current: string | undefined, candidate: string) {
  const time = RunTime.parse(candidate);
  return current === undefined || RunTime.parse(current) < time;
}

export type Failure = "429" | "TIMEOUT" | "5XX" | "INVALID_DATA" | "NETWORK";

export function staleMetadata(reason: Failure, lastAttemptUtc: string) {
  return {
    isStale: true, staleReason: reason, lastAttemptUtc,
    lastErrorCode: reason === "429" ? "UpstreamRateLimitError" :
      reason === "TIMEOUT" ? "UpstreamTimeoutError" : "Upstream" + reason
  };
}

export function markStaleLkg<T extends CorridorDiff & { lastAttemptUtc: string }>(
  latest: T | undefined, reason: Failure, attempt: string
) {
  if (!latest || latest.lastAttemptUtc > attempt) return latest;
  return { ...latest, ...staleMetadata(reason, attempt), status: "STALE_LKG" as const };
}
