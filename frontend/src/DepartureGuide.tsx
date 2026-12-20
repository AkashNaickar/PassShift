import { ArrowRight, Bell, CalendarClock, Signpost } from "lucide-react";
import { windows } from "@passshift/shared/driver";
import type { VehicleProfile } from "@passshift/shared/traveler";
import type { WindowDecision } from "./api";
import type { DeparturePlan } from "./departure";
import "./departure.css";

const peak=(w:WindowDecision)=>Math.max(...w.checkpoints.map(p=>p.gustKmh));
const readings=[
  {label:"Snow at the tunnel",value:(w:WindowDecision)=>w.metrics.maxPortalSnowfallCm.toFixed(2)+" cm"},
  {label:"Lowest air temperature",value:(w:WindowDecision)=>w.metrics.minPortalTempC.toFixed(1).replace("-","−")+"°C"},
  {label:"Strongest gust",value:(w:WindowDecision)=>peak(w).toFixed(1)+" km/h"}
];
const clock=(w:WindowDecision)=>windows[w.slot]!.time;
const dateLabel=new Intl.DateTimeFormat("en-IN",{day:"numeric",month:"short",timeZone:"UTC"});

type Actions = {
  plan:DeparturePlan;vehicle:VehicleProfile;now:number;
  choose:(slot:number)=>void;watch:()=>void;planner:()=>void;road:()=>void;
};

export function DepartureGuide({plan,vehicle,choose,watch,planner,road}:Actions) {
  const {current,alternative:next,home,returnWarning,otherSignal,delayHours}=plan;
  const live=current.mode==="LIVE";
  const selected=vehicle==="2WD"?"2WD":"4×4";
  const other=vehicle==="2WD"?"4×4":"2WD";
  const title=returnWarning && !next ? "Check your return before you leave" : next ? "Better weather at "+clock(next)+" IST" :
    current.signal==="HOLD" ? "Wait for a better forecast" :
    current.signal==="CAUTION" ? "Check the road before you set out" : "Confirm the road is open";
  return <section className="panel departureGuide" aria-labelledby="departure-title">
    <div className="departureInfo">
      <Signpost className="roadSign" size={22} aria-hidden="true"/>
      <div className="departureDate">{!live && "Historical replay · "}{dateLabel.format(new Date(current.windowDate))} · {clock(current)} IST · {selected}</div>
      <h2 id="departure-title">{title}</h2>
      {next ? <p>{"GO forecast · "+delayHours+"h later. Check road access."}</p> :
        current.signal!=="GO" && !returnWarning ? <p>{current.slot===windows.length-1 ? "This is the last crossing window of the day." : "No later window has a GO forecast for this trip."}</p> : !returnWarning && !home ? <p>Weather forecasts don’t confirm police restrictions or road closures.</p> : null}
      {returnWarning ? <p className="departureWarning">{returnWarning}</p> : home ?
        <p>Return · {dateLabel.format(new Date(home.windowDate))} · {clock(home)} IST · {home.signal==="CAUTION"?"Allow for worse conditions":"Favorable"}</p> : null}
      {otherSignal!==current.signal && <p>Selected time · {selected} {current.signal} · {other} {otherSignal}</p>}
    </div>
    {next && <table className="departureTable">
      <thead><tr><th scope="col">Forecast · IST</th><th scope="col">{clock(current)}</th><th scope="col">{clock(next)}</th></tr></thead>
      <tbody>{readings.map(row=><tr key={row.label}><th scope="row">{row.label}</th><td>{row.value(current)}</td><td>{row.value(next)}</td></tr>)}</tbody>
    </table>}
    <div className="departureActions">
      {next && <button className="switchTime" onClick={()=>choose(next.slot)}>Switch to {clock(next)} <ArrowRight size={16}/></button>}
      <button className="roadCheck" onClick={road}>Road restrictions <ArrowRight size={15}/></button>
      {(home || returnWarning) && <button onClick={planner}><CalendarClock size={16}/>Review return</button>}
      {live && <button onClick={watch} title={"Watch "+clock(current)+" IST"}><Bell size={16}/>Watch this window</button>}
    </div>
  </section>;
}
