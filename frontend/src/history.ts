import { computeCorridorDiff } from "@passshift/shared";
import { worstCheckpointIndex } from "@passshift/shared/driver";
import { evaluateCorridorForVehicle, type VehicleProfile } from "@passshift/shared/traveler";
import { windows } from "@passshift/shared/driver";
import type { Head, WindowDecision } from "./api";

export function horizonDates(now:number) {
  const first = new Date(now+330*60_000).toISOString().slice(0,10);
  return [0,1,2].map(offset=>new Date(Date.parse(first)+offset*86_400_000).toISOString().slice(0,10));
}

// Recompute only the visible prefix. Never inherit the published decision digest or write to the head.
export function retrospective(d:WindowDecision, index:number, vehicle:VehicleProfile, evaluations?:Head["runEvaluations"]) {
  const runs=d.comparisonRuns;
  if (!Number.isInteger(index) || index<0 || index>=runs.length-1) return;
  const observed = evaluations?.find(run=>run.runTimeUtc===runs[index]!.runTimeUtc)
    ?.windows.find(window=>window.windowId===windows[d.slot]?.id);
  const derived = computeCorridorDiff(runs[index]!,runs.slice(0,index));
  const base = observed ? {...derived,signal:observed.signal,reason:observed.reason,
    metrics:observed.metrics,verdictText:observed.verdictText} : derived;
  const overlay=evaluateCorridorForVehicle(base,vehicle);
  return {base,decision:{...base,...overlay},adjusted:overlay.adjusted,archived:!!observed};
}

export function historyPoint(d:WindowDecision) {
  // The ribbon follows the same portal reading that drives the hero's portal snow/low metrics.
  const south = d.checkpoints[2];
  const north = d.checkpoints[3];
  if (!south || !north) return worstCheckpointIndex(d);
  if (north.snowfallCm > south.snowfallCm) return 3;
  if (south.snowfallCm > north.snowfallCm) return 2;
  return north.tempC < south.tempC ? 3 : 2;
}

export function dryHistory(d:WindowDecision) {
  return d.comparisonRuns.length===3 &&
    d.comparisonRuns.every(r=>r.checkpoints.every(p=>p.snowfallCm===0));
}
