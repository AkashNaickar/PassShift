import type { CorridorDiff, Metrics } from "./diff";
import type { Signal, Snapshot } from "./schema";

import { evaluateRules } from "./decision";
export { isVolatileFlip, isShifting } from "./decision";

// Severity comes from the decision rules. The secondary label describes the evidence.
export function signalReason(signal: Signal | "STALE_LKG", m: Metrics, runs: readonly Snapshot[]) {
  if (signal === "STALE_LKG") return "LAST VERIFIED";
  if (signal === "GO") {
    if (runs.length < 2) return "SINGLE RUN";
    const changed = runs.slice(1).some((run, index) => run.checkpoints.some((point, i) =>
      point.snowfallCm !== runs[index]!.checkpoints[i]!.snowfallCm));
    return changed ? "PRIOR SWING" : "STEADY";
  }
  if (signal === "CAUTION" && runs.length < 2) return "SINGLE RUN";
  return evaluateRules(m).reason;
}

// Keep the archived reason available for evidence verification.
export function displaySignalReason(decision: Pick<CorridorDiff, "signal" | "reason" | "metrics" | "comparisonRuns">) {
  const {signal, reason, metrics, comparisonRuns} = decision;
  return signal === "GO" && reason === "STABLE" ? signalReason(signal, metrics, comparisonRuns) : reason;
}
