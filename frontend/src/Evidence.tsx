import { ChevronDown } from "lucide-react";
import { names, revisionPath, signed, windows } from "@passshift/shared/driver";
import { formatRunIST } from "@passshift/shared/traveler";
import type { Corridor } from "./useCorridor";
import type { WindowDecision } from "./api";
import "./evidence.css";

function choiceLabel(slot:number|undefined) {
  return slot===undefined ? "No eligible window" : windows[slot]!.time+" IST";
}

export function StabilityExplanation({model}:{model:Corridor}) {
  const {head,choices,adjusted} = model;
  if (!head) return null;
  const path = revisionPath(head);
  const runs = head.comparisonRuns;
  const evidence = head.evidence;
  const primary = evidence?.triggers[0];
  const support = primary?.metrics.flatMap(metric=>evidence?.support[metric] ?? []) ?? [];
  const deciding = head.checkpoints.flatMap((point,index)=>support.includes(point.id) ? [names[index]] : []);
  const peak = Math.max(...path.series,1);
  const newest = path.series.length>1 ? path.series.at(-1)!-path.series.at(-2)! : undefined;
  const snowiest = head.checkpoints.reduce((best,p)=>p.snowfallCm>best.snowfallCm ? p : best);
  const location = names[head.checkpoints.indexOf(snowiest)];
  const changed = path.total>0;
  const summary = snowiest.snowfallCm===0 ? "No snow forecast at any checkpoint" :
    `Most snow forecast at ${location} · ${snowiest.snowfallCm.toFixed(2)} cm`;
  const history = runs.length<2 ? "Only one forecast is available so far." :
    !changed ? `Snow estimates stayed the same across ${runs.length} forecasts.` :
    path.total>Math.abs(path.net) ?
      `${names[path.index]} changed direction. Snow estimates went from ${path.series.map(v=>v.toFixed(2)).join(" → ")} cm.` :
      `${names[path.index]===location && snowiest.snowfallCm>0 ? "That’s" : names[path.index]+" has"} ${Math.abs(path.net).toFixed(2)} cm ${path.net>0?"more":"less"} than the first forecast.`;
  return <details className="stabilityExplanation" data-shift={changed}>
    <summary><span><strong>{head.isStale && "Last available forecast · "}{summary}</strong>
      <span>{history}</span></span>
      <span className="forecastWhy">Why this forecast? <ChevronDown size={16} aria-hidden="true"/></span>
    </summary>
    <div className="stabilityBody">
      <div>
        <p>{adjusted ? head.verdictText : deciding.length ? "Base decision supported by "+deciding.join(", ")+". "+head.verdictText : head.verdictText}</p>
        {choices && <p>Latest only <b>{choiceLabel(choices.single)}</b> · With history <b>{choiceLabel(choices.history)}</b>.
          {choices.agrees ? " Both views agree." : " Recent revisions and cumulative snow movement change the ranking."}</p>}
        {!choices && <p>A comparable recommendation is unavailable for this publication or crossing time.</p>}
        <p>{runs.length>1 ? <>At {names[path.index]}, the cumulative swing is <b>{path.total.toFixed(2)} cm</b>, net change {signed(path.net)} cm, newest change {signed(newest!)} cm.</> : "More forecasts are needed to measure revisions."}</p>
      </div>
      <figure className="evidenceTrend">
        <figcaption>{names[path.index]} snowfall by forecast issue (IST)</figcaption>
        <ol>{runs.map((run,index)=>{
          const stamp=formatRunIST(run.runTimeUtc);
          const value=path.series[index]!;
          return <li key={run.runTimeUtc}><time dateTime={run.runTimeUtc}>{stamp.date} {stamp.time}</time>
            <span className="trendTrack" aria-hidden="true"><i style={{width:(value/peak*100)+"%"}}/></span>
            <strong>{value.toFixed(2)} cm</strong></li>;
        })}</ol>
      </figure>
    </div>
  </details>;
}

export function RunReading({forecast}:{forecast:WindowDecision}) {
  const runs=forecast.comparisonRuns;
  const route=forecast.checkpoints;
  const portalIndex=route[2]!.snowfallCm>=route[3]!.snowfallCm ? 2 : 3;
  return <div className="demoReadings">
    {runs.map((run,index)=><div key={run.runTimeUtc}><b>Run {index+1} · {formatRunIST(run.runTimeUtc).time} IST</b>
      <span>Manali {run.checkpoints[0]!.snowfallCm.toFixed(2)} cm · {names[portalIndex]} {run.checkpoints[portalIndex]!.snowfallCm.toFixed(2)} cm</span></div>)}
  </div>;
}
