import { computeCorridorDiff } from "@passshift/shared";
import { revisionPath, worstCheckpointIndex } from "@passshift/shared/driver";
import { evaluateCorridorForVehicle, type VehicleProfile } from "@passshift/shared/traveler";
import type { WindowDecision } from "./api";

// Recompute only the visible prefix. Never inherit the published decision digest or write to the head.
export function retrospective(d:WindowDecision, index:number, vehicle:VehicleProfile) {
  const runs=d.comparisonRuns;
  if (!Number.isInteger(index) || index<0 || index>=runs.length-1) return;
  const base=computeCorridorDiff(runs[index]!,runs.slice(0,index));
  const overlay=evaluateCorridorForVehicle(base,vehicle);
  return {base,decision:{...base,...overlay},adjusted:overlay.adjusted};
}

export function historyPoint(d:WindowDecision) {
  const path=revisionPath(d);
  return path.total>0 ? path.index : worstCheckpointIndex(d);
}

export function dryHistory(d:WindowDecision) {
  return d.comparisonRuns.length===3 &&
    d.comparisonRuns.every(r=>r.checkpoints.every(p=>p.snowfallCm===0));
}
