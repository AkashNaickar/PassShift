import { Modal } from "./Details";
import { limits } from "@passshift/shared/decision";
import { twoWheelLimits as two } from "@passshift/shared/traveler";
import type { Corridor } from "./useCorridor";

export function Rules({model,close}:{model:Corridor;close:()=>void}) {
  const {baseline,adjusted,head,vehicle,elapsed} = model;
  if (!head || !baseline) return null;
  const m = baseline.metrics;
  const r = baseline.evidence?.thresholds ?? limits;
  const history = baseline.comparisonRuns.length > 1;
  return <Modal title="Planning rules" close={close} action={null}><div className="rules">
    <p><b>{vehicle==="2WD" ? "2WD / Sedan" : "4×4"} · {head.isStale || elapsed ? "Review only" :
      adjusted ? baseline.signal + " → " + head.signal : head.signal + " unchanged"}</b><br/>
      {head.isStale || elapsed ? "Vehicle guidance is paused for this window." :
        adjusted ? head.verdictText :
        vehicle==="4X4" ? "4×4 uses the base forecast without the extra 2WD thresholds." :
        "The 2WD rules do not raise the base alert for this window."}</p>
    <p><b>Base forecast · {baseline.signal}</b> · {baseline.reason}. Max portal snow {m.maxPortalSnowfallCm.toFixed(2)} cm,
      portal air low {m.minPortalTempC.toFixed(1)}°C.
      {history && <> Latest revision across checkpoints · largest snow increase {Math.max(0,m.maxSnowfallDeltaCm).toFixed(2)} cm,
        largest air change {Math.abs(m.tempDeltaC).toFixed(1)}°C.</>}
    </p>
    <p><b>2WD</b> adds CAUTION at ≥ {two.snow} cm of portal snow or portal air ≤ {two.low}°C.
      HOLD at ≥ {two.heavy} cm or ≥ {two.combined} cm with air ≤ {two.cold}°C.</p>
    <p>These planning rules cannot establish traction, road ice or permission to cross. Check local advisories.</p>
    {!baseline.evidence && <p>Legacy forecast. Its original rules are unknown. Current thresholds follow.</p>}
    <p><b>HOLD</b> if the latest snow increase is ≥ {r.flipCm} cm, portal snow is ≥ {r.heavyCm} cm
      or portal snow is ≥ {r.combinedSnowCm} cm with portal air ≤ {r.combinedLowC}°C.</p>
    <p><b>CAUTION</b> otherwise if snow rose ≥ {r.riseCm} cm, air changed ≥ {r.temperatureChangeC}°C,
      portal air is ≤ {r.lowC}°C or portal snow is ≥ {r.advisoryCm} cm. <b>GO</b> means no planning threshold fired.</p>
    <p>Lighting illustrates the selected time. Snow cues show modeled three-hour totals, not road conditions.</p>
  </div></Modal>;
}
