import { CHECKPOINTS, RUN_MS } from "./forecast";
import { Snapshot, type Signal } from "./schema";

import { signalReason } from "./badges";
import { decisionEvidence, evaluateRules, limits, RULES_VERSION } from "./decision";

export interface Metrics {
  maxPortalSnowfallCm: number;
  maxSnowfallDeltaCm: number;
  minPortalTempC: number;
  tempDeltaC: number;
}

export function evaluateSignal(m: Metrics): Signal {
  return evaluateRules(m).signal;
}

function delta(a: number, b: number) {
  return Number((a - b).toFixed(2));
}

function describe(signal: Signal, metrics: Metrics, current: Snapshot,
  first: Snapshot, count: number): string {
  const { checkpoints: [manali, , south] } = current;
  const change = delta(south.snowfallCm, first.checkpoints[2].snowfallCm);
  if (signal === "HOLD" && count > 1 && change >= 1) {
    return "Manali shows " + manali.snowfallCm + " cm, but South Portal rose +" +
      change.toFixed(2) + " cm over " + (count - 1) + (count === 2 ? " revision" : " revisions") +
      ". Pause travel plans and check official advisories.";
  }
  if (signal === "CAUTION" && count > 1 && Math.abs(metrics.tempDeltaC) >= limits.temperatureChangeC) {
    return "The largest temperature revision was " + Math.abs(metrics.tempDeltaC).toFixed(1) +
      "°C " + (metrics.tempDeltaC < 0 ? "colder" : "warmer") + ". Recheck before leaving.";
  }
  const forecast = "Portal forecast: up to " + metrics.maxPortalSnowfallCm.toFixed(2) +
    " cm of snow, low " + metrics.minPortalTempC.toFixed(1) + "°C.";
  if (signal === "HOLD") return forecast + " Pause plans and check official advisories.";
  if (signal === "CAUTION") return forecast + " Recheck before departure.";
  return forecast + (count === 1 ? " First reading. " : " ") + "Check road restrictions before leaving.";
}

export function computeCorridorDiff(current: Snapshot, previous: readonly Snapshot[] = []) {
  Snapshot.parse(current);
  if (previous.length > 2) throw new Error("Expected at most two predecessors");
  const prior = previous.map(p => Snapshot.parse(p))
    .sort((a, b) => Date.parse(a.runTimeUtc) - Date.parse(b.runTimeUtc));
  const ordered = [...prior, current];
  if (prior.some((run, i) => run.slot !== current.slot || run.mode !== current.mode || run.windowDate !== current.windowDate ||
    Date.parse(ordered[i + 1]!.runTimeUtc) - Date.parse(run.runTimeUtc) !== (current.mode === "WHIPSAW" ? 4 : 1) * RUN_MS)) {
    throw new Error("Incomparable or unordered snapshots");
  }

  const last = prior.at(-1);
  const first = ordered[0]!;
  const checkpoints = current.checkpoints.map((point, i) => {
    const before = last?.checkpoints[i];
    const start = first.checkpoints[i]!;
    return {
      ...CHECKPOINTS[i]!, ...point,
      snowfallDeltaCm: before ? delta(point.snowfallCm, before.snowfallCm) : null,
      tempDeltaC: before ? delta(point.tempC, before.tempC) : null,
      snowfallChangeCm: before ? delta(point.snowfallCm, start.snowfallCm) : null,
      tempChangeC: before ? delta(point.tempC, start.tempC) : null
    };
  });
  const portals = current.checkpoints.slice(2, 4);
  const metrics = {
    maxPortalSnowfallCm: Math.max(...portals.map(c => c.snowfallCm)),
    minPortalTempC: Math.min(...portals.map(c => c.tempC)),
    maxSnowfallDeltaCm: Math.max(...checkpoints.map(c => c.snowfallDeltaCm ?? 0)),
    tempDeltaC: checkpoints.map(c => c.tempDeltaC ?? 0).reduce((a,b) => Math.abs(b) > Math.abs(a) ? b : a, 0)
  };
  const signal = evaluateSignal(metrics);
  return {
    ...current, checkpoints, metrics, signal, rulesVersion: RULES_VERSION as typeof RULES_VERSION,
    evidence: decisionEvidence(metrics, checkpoints, ordered),
    reason: signalReason(signal, metrics, ordered),
    previousRunTimeUtc: last?.runTimeUtc ?? null,
    comparisonRuns: ordered,
    verdictText: describe(signal, metrics, current, first, ordered.length)
  };
}

// Publications created before schema v1 have no rule evidence.
export type CorridorDiff = Omit<ReturnType<typeof computeCorridorDiff>, "evidence" | "rulesVersion"> & {
  evidence?: ReturnType<typeof decisionEvidence>;
  rulesVersion?: typeof RULES_VERSION;
};
