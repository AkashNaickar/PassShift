import { CalendarClock, CalendarDays, Check, Clock3, Info, Snowflake, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { revisionPath, windows, windowPhase } from "@passshift/shared/driver";
import { displaySignalReason } from "@passshift/shared";
import type { WindowDecision } from "./api";
import { driverReason, takeaway, type Journey } from "./journey";
import type { Corridor } from "./useCorridor";
import type { TripContext } from "./tripContext";
import { eligibleWindows, planPairs, type Pair } from "./plannerOptions";
import { DaylightRibbon } from "./InstrumentViews";
import { calendarTrip } from "./tripToolsHelpers";
import type { TripSelection } from "./tripContext";

function Low({value}:{value:number}) {
  return <span className={value<=0 ? "low cold" : "low"}>
    {value<=0 ? <Snowflake size={13} aria-label="At or below freezing"/> : "+"}{value.toFixed(1).replace("-","−")}°C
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
  const swing = path.series.length < 2 ? undefined : path.total.toFixed(2) + " cm";
  const swingNote = swing && (path.total > 0 ? swing + " earlier shift" : swing + " across " + path.series.length + " runs");
  const past = phase !== "REPLAY" && phase !== "UPCOMING";
  const tag = phase === "ENDED" ? "Passed" : phase === "STARTED" ? "Started" : "Review";
  return <button className={"windowCard" + (best ? " recommended" : "")} data-past={past} data-signal={leg.signal} data-slot={slot}
    aria-pressed={current} disabled={model.playingRuns} onClick={()=>model.setSlot(slot)}>
    <span className="slotHeader">
      <span className="slotTags">
        {best && <span className="bestTag">Recommended</span>}
        {current && <span className="outTag">Outbound <Check size={12} aria-hidden="true"/></span>}
      </span>
      <span className="slotTitle"><span aria-hidden="true">{["◒","◐","☀","◓"][slot]}</span> {windows[slot]!.name}</span>
    </span>
    <b className="slotTime">{windows[slot]!.time}</b>
    <span className="slotVerdict">
      {past || model.head?.isStale ? <span className="pausedGrade">{past ? tag : "Stale"}</span> : <Grade leg={leg}/>}
      {leg.signal==="GO" ? swingNote : driverReason(leg)}
    </span>
    <span className="readings">
      <span>Portal snow <b>{metrics.maxPortalSnowfallCm.toFixed(2)} cm</b></span>
      <span>Portal low <Low value={metrics.minPortalTempC}/></span>
      <span>Swing <b>{swing ?? "Unknown"}</b></span>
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

function Summary({out,back,trip,selection}:{out:WindowDecision;back:WindowDecision;trip:Journey;selection?:TripSelection | undefined}) {
  const gap = (back.slot-out.slot-1)*3;
  const note = takeaway(out, back);
  function downloadCalendar() {
    if (!selection) return;
    const calendar = calendarTrip(selection);
    if (!calendar) return;
    const url = URL.createObjectURL(new Blob([calendar],{type:"text/calendar;charset=utf-8"}));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "passshift-" + selection.date + ".ics";
    anchor.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const canCalendar = selection?.mode === "LIVE" && !!calendarTrip(selection);
  return <section className="itinerary" aria-label="Round-trip summary" aria-live="polite">
    <div className="itineraryTop">
      <span>Selected round trip</span>
      {selection?.mode === "LIVE" && <button type="button" className="itineraryCalendar" disabled={!canCalendar} onClick={downloadCalendar}
        title={canCalendar ? "Download .ics for both crossing windows" : "Calendar export is available for live travel dates only"}>
        <CalendarDays size={14} aria-hidden="true"/>Calendar (.ics)
      </button>}
    </div>
    <div className="tripLine">
      <Leg leg={out} route={trip.outbound} label="Outbound"/>
      <div className="stay"><span className="itineraryGap" data-zero={back.slot-out.slot===1}><Clock3 size={14}/>
        {gap === 0 ? "Back-to-back · 0h gap" : gap+"h forecast-window gap"}
      </span></div>
      <Leg leg={back} route={trip.inbound} label="Return"/>
    </div>
    <div className={"takeaway " + note.tone}>
      {note.tone === "clear" ? <Check size={17}/> : <TriangleAlert size={17}/>}{note.text}
    </div>
    <p className="plannerGapNote">Allow time for both drives when planning your stop in {trip.destination}.</p>
  </section>;
}

interface Props {
  model:Corridor;
  trip:Journey;
  back:number;
  setBack:(slot:number)=>void;
  context?:TripContext;
}

function PairDetails({pair}:{pair:Pair}) {
  const gapLabel = pair.gap === 0 ? "Back-to-back" : pair.gap + "h stay";
  return <>
    <span>{windows[pair.out.slot]!.time} → {windows[pair.back.slot]!.time}</span>
    <span>{pair.swing === undefined ? "Prior swing unknown" : pair.swing.toFixed(2)+" cm prior swing"} · {gapLabel} · {pair.cautions ? pair.cautions+" CAUTION" : "Both GO"}</span>
  </>;
}

export function Planner({model,trip,back,setBack,context}:Props) {
  const [minimumGap,setMinimumGap] = useState(0);
  const [minimumStay,setMinimumStay] = useState(0);
  const {head,slot} = model;
  if (!head) return <section className="panel planner">{model.busy || "No forecast available."}</section>;
  const date = head.windowDate;
  const disabled = !!model.busy || model.playingRuns || !!context?.preview;
  const {available,pairs,earliest,steady,more} = planPairs(head.windows, model.now, head.isStale, minimumGap, minimumStay);
  const later = pairs.filter(pair=>pair.out.slot===slot);
  const requestedDate = context?.selection.returnDate;
  const requestedSlot = context ? context.selection.returnSlot : back;
  const selected = context ? (requestedDate===head.windowDate ? later.find(pair=>pair.back.slot===requestedSlot) : undefined) :
    later.find(pair=>pair.back.slot===back) ?? later[0];
  const firstReturn = eligibleWindows(head.windows, model.now, head.isStale)[0];
  const paused = context?.preview ? "Return check paused while viewing an earlier forecast." :
    head.isStale ? "Return check paused until a fresh forecast is available." :
    model.elapsed ? "Return check paused. Select an upcoming outbound window." :
    head.signal==="HOLD" ? "Outbound is on hold. This trip is unsuitable even if the return is GO. Select another departure." : undefined;
  const emptyReason = minimumStay > 0 ? "Usable stay cannot be verified because travel durations are unavailable. Remove the confirmed-stay requirement to compare forecast-window gaps." :
    available.length && !pairs.length ? "No pair meets your minimum forecast-window gap. Choose a shorter gap or another date." :
    pairs.length && !earliest ? "All matching pairs have a return-trap warning. Reconsider the date or conditions." :
    !available.length ? "No eligible round trip on this date. Consider another date." : undefined;
  function chooseReturn(next:number) {
    if (context) context.setReturn(date,next);
    else setBack(next);
  }
  function apply(pair:Pair) {
    model.setSlot(pair.out.slot);
    chooseReturn(pair.back.slot);
  }
  function planReturnOnly() {
    if (!context || !firstReturn) return;
    context.resume({mode:context.selection.mode,date:firstReturn.windowDate,slot:firstReturn.slot,
      vehicle:context.selection.vehicle,direction:trip.reversed ? "MANALI_TO_SISSU" : "SISSU_TO_MANALI"});
  }
  return <section className="panel planner" aria-label="Day-trip planner">
    <div className="plannerHeader">
      <h2 className="flex items-center gap-2"><CalendarClock size={20}/>Plan your day trip</h2>
      <p>{trip.outbound} · {head.windowDate} · {model.vehicle} · IST</p>
    </div>
    <div className="plannerConstraints">
      <label>Minimum time at destination
        <select value={minimumGap} onChange={event=>setMinimumGap(Number(event.target.value))}>
          <option value={0}>Any gap</option><option value={3}>3 hours</option><option value={6}>6 hours</option>
        </select>
      </label>
      <label>Return buffer
        <select value={minimumStay} onChange={event=>setMinimumStay(Number(event.target.value))}>
          <option value={0}>No minimum</option><option value={1}>1 hour</option><option value={3}>3 hours</option><option value={6}>6 hours</option>
        </select>
      </label>
      {context && <button type="button" disabled={disabled || !firstReturn} onClick={planReturnOnly}>Already in {trip.destination}? Plan return only</button>}
    </div>
    <p className="plannerGapNote">The gap between windows includes travel time. Check road access before leaving.</p>
    <DaylightRibbon head={head} activeSlot={slot} destination={trip.destination}
      disabled={!!model.busy || model.playingRuns || !!context?.preview} onChoose={next=>model.setSlot(next)}
      pair={!paused && selected ? { out: selected.out.slot, back: selected.back.slot } : null}/>
    <div className="slots" role="group" aria-label={"Outbound · " + trip.outbound}>
      {head.windows.map(leg=><WindowCard key={leg.slot} leg={leg} model={model}/>)}
    </div>
    {model.choices && model.choices.history===undefined && <p>{model.remaining ?
      "No recommendation for the remaining windows." : "No upcoming windows left for this date."} Check current road restrictions.</p>}
    {!context?.preview && <div className="plannerTrades" aria-label="Round-trip options">
      {[{label:"Earliest departure",pair:earliest},{label:"Steadiest",pair:steady},{label:"More time",pair:more}].map(({label,pair})=><div key={label}>
        <b>{label}</b>
        {pair ? <><PairDetails pair={pair}/>
          <button disabled={disabled} onClick={()=>apply(pair)}>Apply {label.toLowerCase()}</button></> :
          <span>{label==="Steadiest" && earliest ? "Comparable revision history unavailable." : "No matching pair."}</span>}
      </div>)}
      {emptyReason && <p role="status">{emptyReason}</p>}
    </div>}
    <div className="returnLine">
      <h3>Return trip <span>({trip.inbound})</span></h3>
      {!!later.length && !paused && <div role="group" aria-label="Return window" className="returnPills">
        {later.map(({back:d})=><button key={d.slot} className={d.signal} aria-pressed={selected?.back.slot===d.slot}
          disabled={disabled} onClick={()=>chooseReturn(d.slot)}>
          {windows[d.slot]!.time}<span><i/>{d.signal}</span>
        </button>)}
      </div>}
      {context && requestedSlot!==undefined && <button className="clearReturn" disabled={disabled} onClick={()=>context.setReturn(null)}>Clear return</button>}
    </div>
    {paused || !selected ? <div className="tripNote" role="status">{paused ??
      (requestedSlot!==undefined && context ? "Selected return cannot be revalidated for this departure and your constraints. Choose another return or clear it." :
      emptyReason ?? (later.length ? "Select a return window or apply a round-trip option." : "No eligible return follows this departure. Select an earlier departure or another date."))}</div> :
      <Summary out={selected.out} back={selected.back} trip={trip} selection={context?.selection}/>}
    <details className="ranking">
      <summary><Info size={15}/>How windows are ranked</summary>
      <p>Round-trip recommendations exclude HOLD, started Live windows and return-trap warnings. Earliest departure sorts by start time, Steadiest prefers GO and then lower prior swing, and More time maximizes the forecast-window gap.</p>
      <p>Revision swing totals the absolute snowfall changes at the most variable checkpoint. Net change compares only the first and last runs.</p>
      <p>A forecast-window gap cannot establish usable stay in {trip.destination} without verified travel duration and road access.</p>
    </details>
  </section>;
}
