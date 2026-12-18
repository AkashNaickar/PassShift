import type { Metrics } from "./diff";
import type { Signal, Snapshot } from "./schema";

import { evaluateRules } from "./decision";
export { isVolatileFlip, isShifting } from "./decision";

// Severity comes from the decision rules. The secondary label describes the evidence.
export function signalReason(signal: Signal | "STALE_LKG", m: Metrics, runs: readonly Snapshot[]) {
  if (signal === "STALE_LKG") return "LAST VERIFIED";
  if (signal === "GO") return "STABLE";
  if (signal === "CAUTION" && runs.length < 2) return "SINGLE RUN";
  return evaluateRules(m).reason;
}
