import { CalendarClock, Check, Clock3, Info, Snowflake, TriangleAlert } from "lucide-react";
import { canPlan, revisionPath, windows, windowPhase } from "@passshift/shared/driver";
import { displaySignalReason } from "@passshift/shared";
import type { WindowDecision } from "./api";
import { driverReason, takeaway, type Journey } from "./journey";
import type { Corridor } from "./useCorridor";

function Low({value}:{value:number}) {
  return <span className={value<=0 ? "low cold" : "low"}>
    {value<=0 ? <Snowflake size={13} aria-label="At or below freezing"/> : "+"}{value.toFixed(1)}°C
  </span>;
}

function Grade({leg}:{leg:WindowDecision}) {
  return <span className={"grade " + leg.signal}>{leg.signal==="GO" ? "GO · "+displaySignalReason(leg) : leg.signal}</span>;
}

function WindowCard({leg, model}:{leg:WindowDecision; model:Corridor}) {
  const {slot,metrics} = leg;
  const current = slot === model.slot;
  const best = slot === model.choices?.history;
  const path = revisionPath(leg);
  const phase = windowPhase(leg, model.now);
  const past = phase !== "REPLAY" && phase !== "UPCOMING";
  const tag = phase === "ENDED" ? "Passed" : phase === "STARTED" ? "Started" : "Review";
  return <button className={"windowCard" + (best ? " recommended" : "")} data-past={past} data-slot={slot}
    aria-pressed={current} disabled={model.playingRuns} onClick={()=>model.setSlot(slot)}>
    {best && <span className="bestTag">Recommended</span>}
    <span className="slotTitle"><span aria-hidden="true">{["◒","◐","☀","◓"][slot]}</span> {windows[slot]!.name}</span>
    <b className="slotTime">{windows[slot]!.time}</b>
    <span className="slotVerdict">
      {current && <span className="outTag">Outbound <Check size={12}/></span>}
      {past || model.head?.isStale ? <span className="pausedGrade">{past ? tag : "Stale"}</span> : <Grade leg={leg}/>}
      {driverReason(leg)}
    </span>
    <span className="readings">
      <span>Portal snow <b>{metrics.maxPortalSnowfallCm.toFixed(2)} cm</b></span>
      <span>Portal low <Low value={metrics.minPortalTempC}/></span>
      <span>Revision swing <b>{path.series.length > 1 ? path.total.toFixed(2) + " cm swing" : "First run · swing unknown"}</b></span>
    </span>
  </button>;
}

function Leg({leg,route,label}:{leg:WindowDecision;route:string;label:string}) {
  return <div className="tripLeg">
    <span>{label} · {windows[leg.slot]!.time}</span>
    <strong>{route.toUpperCase()} <Grade leg={leg}/></strong>
    <span>{leg.metrics.maxPortalSnowfallCm.toFixed(2)} cm snow · <Low value={leg.metrics.minPortalTempC}/></span>
  </div>;
}

function Summary({out,back,trip}:{out:WindowDecision;back:WindowDecision;trip:Journey}) {
  const note = takeaway(out, back);
  return <section className="itinerary" aria-label="Round-trip summary" aria-live="polite">
    <div className="tripLine">
      <Leg leg={out} route={trip.outbound} label="Outbound"/>
      <div className="stay"><span className="itineraryGap" data-zero={back.slot-out.slot===1}><Clock3 size={14}/>
        {back.slot-out.slot===1 ? "Back-to-back · 0h gap" : "~"+(back.slot-out.slot-1)*3+" hrs between windows"}
      </span></div>
      <Leg leg={back} route={trip.inbound} label="Return"/>
    </div>
    <div className={"takeaway " + note.tone}>
      {note.tone === "clear" ? <Check size={17}/> : <TriangleAlert size={17}/>}{note.text}
    </div>
  </section>;
}

interface Props {
  model:Corridor;
  trip:Journey;
  back:number;
  setBack:(slot:number)=>void;
}

export function Planner({model,trip,back,setBack}:Props) {
  const {head,slot} = model;
  if (!head) return <section className="panel planner">{model.busy || "No forecast available."}</section>;
  const valid = (leg:WindowDecision)=>leg.signal!=="HOLD" && canPlan(leg,model.now,head.isStale);
  const later = head.windows.slice(slot+1).filter(valid);
  const pairs = head.windows.filter(valid).flatMap(out=>head.windows.slice(out.slot+1).filter(valid).map(back=>({
    out,back,gap:(back.slot-out.slot-1)*3,swing:Math.max(revisionPath(out).total,revisionPath(back).total),
    cautions:Number(out.signal==="CAUTION")+Number(back.signal==="CAUTION"),
    known:out.comparisonRuns.length>1 && back.comparisonRuns.length>1
  })));
  const ranked = pairs.filter(pair=>pair.known).sort((a,b)=>a.cautions-b.cautions || a.swing-b.swing || a.gap-b.gap);
  const steady = ranked[0];
  const more = steady && ranked.filter(pair=>pair.gap>steady.gap).sort((a,b)=>b.gap-a.gap || a.cautions-b.cautions || a.swing-b.swing)[0];
  const selected = later.find(d=>d.slot === back) ?? later[0];
  const paused = head.isStale ? "Return check paused until a fresh forecast is available." :
    model.elapsed ? "Return check paused. Select an upcoming outbound window." :
    head.signal==="HOLD" ? "Outbound is on hold. Select another departure." : undefined;
  return <section className="panel planner" aria-label="Day-trip planner">
    <div className="plannerHeader">
      <h2 className="flex items-center gap-2"><CalendarClock size={20}/>Day-trip planner</h2>
      <p>Select your outbound window (IST).</p>
    </div>
    <div className="slots" role="group" aria-label={"Outbound · " + trip.outbound}>
      {head.windows.map(leg=><WindowCard key={leg.slot} leg={leg} model={model}/>)}
    </div>
    {model.choices && model.choices.history===undefined && <p>{model.remaining ?
      "No recommendation for the remaining windows." : "No upcoming windows left for this date."} Check current road restrictions.</p>}
    {steady && more && <div className="plannerTrades" aria-label="Round-trip options">
      {[["Steadiest",steady],["More time",more]].map(([label,value])=>{
        const pair = value as typeof steady;
        return <div key={String(label)}><b>{String(label)}</b>
          <span>{windows[pair.out.slot]!.time} → {windows[pair.back.slot]!.time} · {pair.swing.toFixed(2)} cm prior swing · {pair.gap ? "~"+pair.gap+"h gap" : "back-to-back"}</span>
          <button disabled={model.playingRuns} onClick={()=>{model.setSlot(pair.out.slot);setBack(pair.back.slot);}}>Apply {String(label).toLowerCase()}</button>
        </div>;
      })}
    </div>}
    <div className="returnLine">
      <h3>Return leg <span>({trip.inbound})</span></h3>
      {selected && !paused && <div role="group" aria-label="Return window" className="returnPills">
        {later.map(d=><button key={d.slot} className={d.signal} aria-pressed={selected.slot===d.slot}
          disabled={model.playingRuns} onClick={()=>setBack(d.slot)}>
          {windows[d.slot]!.time}<span><i/>{d.signal}</span>
        </button>)}
      </div>}
    </div>
    {paused || !selected ? <div className="tripNote" role="status">{paused ?? (pairs.length ? "No usable return follows this departure. Select an earlier window." : "No valid round trip for this date. Consider an overnight stay or a different date.")}</div> :
      <Summary out={head} back={selected} trip={trip}/>}
    <details className="ranking">
      <summary><Info size={15}/>How windows are ranked</summary>
      <p>We skip HOLD and started Live windows, prefer GO over CAUTION, then minimise portal snow plus revision swing. Earliest wins a tie.</p>
      <p>Revision swing totals the absolute snowfall changes at the most variable checkpoint. Net change compares only the first and last runs.</p>
      <p>Time at {trip.destination} is the gap between forecast windows. Actual travel time and local restrictions can shorten your stay.</p>
    </details>
  </section>;
}
