import { Check, History as Clock } from "lucide-react";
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
  if (dryHistory(forecast)) return <div className="dryHistory">Steady across 3 forecast runs ({runs.map(r=>formatRunIST(r.runTimeUtc).utc.slice(0,3)).join(" · ")}) · 0.00 cm snow</div>;
  return <div className="historyBar">
    <div className="issueLabel"><b><Clock size={15}/>Forecast issued</b>
      <span>Same {date} · {time} IST crossing</span>
      <strong>{names[point]} snow</strong></div>
    <div className="stops" role="group" aria-label={names[point]+" forecast history"} onKeyDown={e=>{
      if (disabled || !["ArrowRight","ArrowLeft"].includes(e.key)) return;
      e.preventDefault();
      const next=Math.max(0, Math.min(last,index+(e.key==="ArrowLeft"?-1:1)));
      choose(next);
      e.currentTarget.querySelectorAll("button")[next]?.focus({preventScroll:true});
    }}>
      {runs.map((r,i)=>{
        const stamp=formatRunIST(r.runTimeUtc);
        return <button key={r.runTimeUtc} disabled={disabled} aria-pressed={index===i} tabIndex={index===i?0:-1}
          onClick={()=>choose(i)}>
          <span>{stamp.date} <time>{stamp.time}</time></span>
          <b>{r.checkpoints[point]!.snowfallCm.toFixed(2)} cm</b>
          {i===last && <small>{index===last && <Check size={12}/>}Latest</small>}
        </button>;
      })}
    </div>
  </div>;
}
