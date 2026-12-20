import { useState } from "react";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { windows } from "@passshift/shared/driver";
import type { VehicleProfile } from "@passshift/shared/traveler";
import { RoadStudy } from "./RoadStudy";
import { DecisionStudy } from "./DecisionStudy";
import study from "./decision-study.json";
import "./town-comparison.css";

const sample = study.blindSpots;
const dates = new Intl.DateTimeFormat("en-IN",{day:"numeric",month:"short",timeZone:"UTC"});
const featured = sample.cases.findIndex(row=>row.date==="2026-12-10" && row.slot===0);

export function TownComparison({vehicle}:{vehicle:VehicleProfile}) {
  const [index,setIndex] = useState(Math.max(0,featured));
  const example=sample.cases[index]!;
  const results=sample[vehicle];
  const groups=[
    {label:"GO",count:results.unchanged},
    {label:"CAUTION",count:results.caution},
    {label:"HOLD",count:results.hold}
  ];
  const move=(by:number)=>setIndex(i=>(i+by+sample.cases.length)%sample.cases.length);
  const warnedPct=Math.round(100*(results.caution+results.hold)/results.total);
  return <section id="forecast-study" className="panel townComparison" aria-labelledby="town-title">
    <div className="townDetails">
    <div className="townSummary">
      <p className="townKicker">Forecast study · 21 Nov – 18 Dec 2026</p>
      <h2 id="town-title">Why check beyond Manali?</h2>
      <p>Snow of at least 1 cm was forecast at a tunnel entrance in {sample.snowy} time slots. How often did Manali’s forecast show <b>0 cm</b> at the same time?</p>
      <p className="townStat">{sample.cases.length} <span>of {sample.snowy} times</span></p>
      <p className="townScope">We checked {study.windows} three-hour periods over {study.days} days. This gap appeared on {sample.days} days.</p>
    </div>
    <div className="townExample">
      <div className="townPager">
        <button type="button" aria-label="Previous forecast example" onClick={()=>move(-1)}><ChevronLeft size={18}/></button>
        <span>{dates.format(new Date(example.date))} · {windows[example.slot]!.time} IST</span>
        <button type="button" aria-label="Next forecast example" onClick={()=>move(1)}><ChevronRight size={18}/></button>
      </div>
      <div className="townPair" aria-live="polite" aria-atomic="true">
        <span className="townDate">{dates.format(new Date(example.date))} · {windows[example.slot]!.time} IST</span>
        <div>Manali<strong>{example.manaliCm.toFixed(2)} cm</strong><b data-verdict={example[vehicle].town}>{example[vehicle].town}</b></div>
        <ArrowRight size={18} aria-hidden="true"/>
        <div>Tunnel entrance<strong>{example.portalCm.toFixed(2)} cm</strong><b data-verdict={example[vehicle].passshift}>{example[vehicle].passshift}</b></div>
      </div>
      <small>Archived example {index+1} of {sample.cases.length} · {vehicle==="2WD"?"2WD":"4×4"}</small>
    </div>
    <div className="townBreakdown">
      <h3>What changed for {vehicle==="2WD"?"2WD":"4×4"} drivers?</h3>
      <p>Manali’s forecast alone suggested GO for {results.total} crossings. Checking the full route changed <b>{warnedPct}%</b> of those decisions to CAUTION or HOLD.</p>
      <div className="townBar" aria-hidden="true">{groups.map(g=><span key={g.label} style={{flex:g.count}} data-verdict={g.label}/>)}</div>
      <div className="townLegend">{groups.map(g=><span key={g.label} data-verdict={g.label}><b>{g.count}</b> {g.label}</span>)}</div>
    </div>
    </div>
    <RoadStudy/>
    <DecisionStudy/>
  </section>;
}
