import { createHash } from "node:crypto";
import { rawKey, windows, type CorridorDiff, type Suite } from "@passshift/shared";

// Only JSON domain values enter the digest. Object keys are sorted, arrays stay ordered.
export function digest(value:unknown) {
  const json = JSON.stringify(value, (_, v) => {
    if (v === undefined || (typeof v === "number" && !Number.isFinite(v))) throw new Error("Invalid evidence");
    if (!v || typeof v !== "object" || Array.isArray(v)) return v;
    return Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]]));
  });
  return createHash("sha256").update(json).digest("hex");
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
  return {...slots[0]!,windows:slots};
}
