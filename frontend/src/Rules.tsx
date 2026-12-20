import study from "./decision-study.json";
import { Modal } from "./Details";
import { formatThresholdMargin, limits, thresholdMargins } from "@passshift/shared/decision";
import { twoWheelLimits as two } from "@passshift/shared/traveler";
import type { Corridor } from "./useCorridor";
import { displaySignalReason, fixtureBacktest } from "@passshift/shared";

export function Rules({model,close}:{model:Corridor;close:()=>void}) {
  const {baseline,adjusted,head,vehicle,elapsed} = model;
  if (!head || !baseline) return null;
  const m = baseline.metrics;
  const r = baseline.evidence?.thresholds ?? limits;
  const history = baseline.comparisonRuns.length > 1;
  const backtest = fixtureBacktest;
  const divergence = backtest.scenarios.reduce((sum,s)=>sum+s.divergentEvaluations,0);
  const evaluations = backtest.scenarios.reduce((sum,s)=>sum+s.windowEvaluations,0);
  const sensitivity = backtest.scenarios.flatMap(s=>s.sensitivity).filter(s=>s.offsetCm!==0)
    .reduce((sum,s)=>sum+s.changedEvaluations,0);
  const margins = thresholdMargins(m,vehicle);
  const next = margins.filter(row=>row.signal==="HOLD" && !row.active)
    .map(row=>({row,missing:row.conditions.filter(condition=>!condition.reached)}))
    .sort((a,b)=>a.missing.length-b.missing.length);
  return <Modal title="Planning rules" close={close} action={null}><div className="rules">
    <p><b>{vehicle==="2WD" ? "2WD" : "4×4"} · {head.isStale || elapsed ? "Review only" :
      adjusted ? baseline.signal + " → " + head.signal : head.signal + " unchanged"}</b><br/>
      {head.isStale || elapsed ? "Vehicle guidance is paused for this window." :
        adjusted ? head.verdictText :
        vehicle==="4X4" ? "4×4 uses the base forecast without the extra 2WD thresholds." :
        "The 2WD rules do not raise the base alert for this window."}</p>
    <p><b>Base forecast · {baseline.signal}</b> · {displaySignalReason(baseline)}. Max portal snow {m.maxPortalSnowfallCm.toFixed(2)} cm,
      portal air low {m.minPortalTempC.toFixed(1)}°C.
      {history && <> Latest revision across checkpoints · largest snow increase {Math.max(0,m.maxSnowfallDeltaCm).toFixed(2)} cm,
        largest air change {Math.abs(m.tempDeltaC).toFixed(1)}°C.</>}
    </p>
    <p><b>2WD</b> adds CAUTION at ≥ {two.snow} cm of portal snow or portal air ≤ {two.low}°C.
      HOLD at ≥ {two.heavy} cm or ≥ {two.combined} cm with air ≤ {two.cold}°C.</p>
    <aside className="marginCallout"><h3>Distance to flip</h3>
      {head.signal==="HOLD" ? <p>A HOLD threshold is already met.</p> :
        (next[0] ? <p>{formatThresholdMargin(next[0].row)}</p> : <p>No margin available.</p>)}
      <details><summary>All current policy margins</summary><ul>
        {margins.map(row=><li key={row.code}>{formatThresholdMargin(row)}</li>)}
      </ul></details>
    </aside>
    <details><summary>Policy audit &amp; sensitivity</summary>
    <p><b>Four-week comparison</b> · {study.dryTownSnowyPortal} of {study.windows} windows had zero forecast snow in Manali and at least 1 cm at a tunnel portal. Revision history changed {study.revised} of {study.evaluations} vehicle-specific verdicts. See Forecast Study for the full comparison.</p>
    <p><b>Archived fixture coverage</b> · {backtest.scenarios.length} scenarios, {backtest.rulesVersion}.{" "}
      {divergence} of {evaluations} history-aware verdicts differed from latest-only. {sensitivity} evaluated outcomes changed across the ±0.5 cm sweep.{" "}
      {backtest.note}. See the reproducible fixture backtest in the project README.</p>
    <p>Corridor policy {baseline.evidence?.rulesVersion ?? baseline.rulesVersion ?? "unavailable"} · ECMWF model guidance for this route.</p>
    </details>
    <p>These planning rules cannot establish traction, road ice or permission to cross. Check local advisories.</p>
    {!baseline.evidence && <p>Published rule version: {baseline.rulesVersion ?? "unknown"}. Original threshold evidence is unavailable; current thresholds follow.</p>}
    <table className="thresholdMatrix"><tbody>
      <tr><th scope="row">HOLD</th><td>Latest snow increase ≥ {r.flipCm} cm, portal snow ≥ {r.heavyCm} cm, or portal snow ≥ {r.combinedSnowCm} cm with portal air ≤ {r.combinedLowC}°C</td></tr>
      <tr><th scope="row">CAUTION</th><td>Otherwise, snow rose ≥ {r.riseCm} cm, air changed ≥ {r.temperatureChangeC}°C, portal air ≤ {r.lowC}°C or portal snow ≥ {r.advisoryCm} cm</td></tr>
      <tr><th scope="row">GO</th><td>No planning threshold fired</td></tr>
    </tbody></table>
    <p>Lighting illustrates the selected time. Snow cues show modeled three-hour totals, not road conditions.</p>
  </div></Modal>;
}
