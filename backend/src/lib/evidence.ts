import { createHash } from "node:crypto";
import { canonicalBytes, computeCorridorDiff, rawKey, windows, type CorridorDiff, type Suite } from "@passshift/shared";

export function digest(value:unknown) {
  return createHash("sha256").update(canonicalBytes(value)).digest("hex");
}

export function sealWindow(window:CorridorDiff) {
  const windowId = windows[window.slot]!.id;
  const sources = window.comparisonRuns.map(run=>({
    runTimeUtc:run.runTimeUtc, key:rawKey(run.mode,run.runTimeUtc)
  }));
  const inputDigest = digest({windowId, sources, runs:window.comparisonRuns});
  // Hash the decision before adding execution-specific metadata.
  const decisionDigest = digest({inputDigest,window});
  return {...window,windowId,sources,inputDigest,decisionDigest};
}

export type EvidenceIds = Omit<ReturnType<typeof sealWindow>,keyof CorridorDiff>;

export function verifyWindow(stored:CorridorDiff & Partial<EvidenceIds>, published:CorridorDiff & Partial<EvidenceIds>) {
  if (!published.decisionDigest && !stored.decisionDigest) return "LEGACY";
  const {windowId, sources, inputDigest, decisionDigest, ...decision} = stored;
  if (!windowId || !sources || !inputDigest || !decisionDigest) return "MISMATCH";
  return digest(stored) === digest(published) && digest(sealWindow(decision)) === digest(stored)
    ? "MATCH" : "MISMATCH";
}

export function sealSuite(suite:Suite) {
  const slots = suite.windows.map(sealWindow);
  const runEvaluations = suite.comparisonRuns.map((run,index) => ({
    runTimeUtc:run.runTimeUtc,
    windows:suite.windows.map(window => {
      const {signal,reason,metrics,slot,verdictText} = computeCorridorDiff(
        window.comparisonRuns[index]!, window.comparisonRuns.slice(0,index));
      return {windowId:windows[slot]!.id,signal,reason,metrics,verdictText};
    })
  }));
  return {...slots[0]!,windows:slots,runEvaluations};
}

export type RunEvaluation = ReturnType<typeof sealSuite>["runEvaluations"][number];
