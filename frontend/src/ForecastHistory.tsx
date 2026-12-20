import { names, windows } from "@passshift/shared/driver";
import { formatRunIST } from "@passshift/shared/traveler";
import { dryHistory, historyPoint } from "./history";
import type { WindowDecision } from "./api";

export function History({forecast,index,choose,disabled}:{
  forecast:WindowDecision;index:number;choose:(i:number)=>void;disabled:boolean
}) {
  const runs=forecast.comparisonRuns;
  const last=runs.length-1;
  const point=historyPoint(forecast);
  const date=new Date(forecast.windowDate+"T00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",timeZone:"UTC"});
  const time=windows[forecast.slot]!.time;
  const dry=dryHistory(forecast);
  return <div className="forecastRibbon">
    <div className="ribbonCaption">
      <strong>{dry ? "No snow in all three forecasts" : names[point]+" snow forecast"}</strong>
      <span>{date} · {time} IST</span>
    </div>
    <div className="forecastStops" role="group" aria-label={names[point]+" forecast history"} onKeyDown={e=>{
      if (disabled || dry || !["ArrowRight","ArrowLeft"].includes(e.key)) return;
      e.preventDefault();
      const next=Math.max(0, Math.min(last,index+(e.key==="ArrowLeft"?-1:1)));
      choose(next);
      e.currentTarget.querySelectorAll("button")[next]?.focus({preventScroll:true});
    }}>
      {runs.map((r,i)=>{
        const stamp=formatRunIST(r.runTimeUtc);
        return <button key={r.runTimeUtc} disabled={disabled || dry} aria-pressed={index===i} tabIndex={index===i?0:-1}
          onClick={()=>choose(i)}>
          <span className="issueTime">{stamp.date} <time>{stamp.time}</time></span>
          <b>{r.checkpoints[point]!.snowfallCm.toFixed(2)} cm</b>
          {i===last && <small>Latest</small>}
        </button>;
      })}
    </div>
  </div>;
}
