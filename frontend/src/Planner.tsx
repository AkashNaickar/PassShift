import { PassRoad } from "./AlpineMarks";
import { CalendarDays, Check, Clock3, Info, Snowflake, TriangleAlert, Sunrise, Sun, Sunset, SunMedium } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { canPlan, revisionPath, windows, windowPhase } from "@passshift/shared/driver";
import { displaySignalReason } from "@passshift/shared";
import { evaluateCorridorForVehicle } from "@passshift/shared/traveler";
import type { Head, WindowDecision } from "./api";
import { driverReason, takeaway, type Journey } from "./journey";
import type { Corridor } from "./useCorridor";
import type { TripContext } from "./tripContext";
import { eligibleWindows, planPairs, type Pair } from "./plannerOptions";
import { DaylightRibbon } from "./InstrumentViews";
import { calendarTrip } from "./tripToolsHelpers";
import type { TripSelection } from "./tripContext";

const OVERNIGHT_NOTE = "Arrange a place to stay and check road restrictions before each crossing.";

function dayLabel(date:string) {
  return new Date(date+"T00:00:00Z").toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short",timeZone:"UTC"});
}

function nightsBetween(from:string,to:string) {
  const days = Math.round((Date.parse(to+"T00:00:00Z")-Date.parse(from+"T00:00:00Z"))/86_400_000);
  return Number.isFinite(days) ? Math.max(0,days) : 0;
}

function nightLabel(nights:number) {
  return nights + " night" + (nights===1 ? "" : "s");
}

type DayIssue = "missing" | "stale" | "mismatch";
interface ReturnDay {
  date:string;
  available:boolean;
  issue:DayIssue | null;
  legs:WindowDecision[];
}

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
  const PeriodIcon = [Sunrise,SunMedium,Sun,Sunset][slot]!;
  const current = slot === model.slot;
  const best = slot === model.choices?.history;
  const path = revisionPath(leg);
  const phase = windowPhase(leg, model.now);
  const swing = path.series.length < 2 ? undefined : path.total.toFixed(2) + " cm";
  const swingNote = swing && (path.total > 0 ? "Snow forecast changed by " + swing : "Snow forecast unchanged");
  const past = phase !== "REPLAY" && phase !== "UPCOMING";
  const tag = phase === "ENDED" ? "Passed" : phase === "STARTED" ? "Started" : "Review";
  return <button className={"windowCard" + (best ? " recommended" : "")} data-past={past} data-signal={leg.signal} data-slot={slot}
    aria-pressed={current} disabled={model.playingRuns} onClick={()=>model.setSlot(slot)}>
    <span className="slotHeader">
      <span className="slotTags">
        {best && <span className="bestTag">Recommended</span>}
        {current && <span className="outTag" aria-label="Selected outbound">{!best && "Selected"}<Check size={14} aria-hidden="true"/></span>}
      </span>
      <span className="slotTitle"><PeriodIcon size={16} aria-hidden="true"/> {windows[slot]!.name}</span>
    </span>
    <b className="slotTime">{windows[slot]!.time}</b>
    <span className="slotVerdict">
      {past || model.head?.isStale ? <span className="pausedGrade">{past ? tag : "Stale"}</span> : <Grade leg={leg}/>}
      {leg.signal==="GO" ? swingNote : driverReason(leg)}
    </span>
    <span className="readings">
      <span>Portal snow <b>{metrics.maxPortalSnowfallCm.toFixed(2)} cm</b></span>
      <span>Low temp <Low value={metrics.minPortalTempC}/></span>
      <span>Snow change <b>{swing ?? "Unknown"}</b></span>
    </span>
  </button>;
}

function Leg({leg,route,label}:{leg:WindowDecision;route:string;label:string}) {
  return <div className="tripLeg">
    <span>{label} · {dayLabel(leg.windowDate)} · {windows[leg.slot]!.time}</span>
    <strong>{route.toUpperCase()} <Grade leg={leg}/></strong>
    <span>{leg.metrics.maxPortalSnowfallCm.toFixed(2)} cm snow · <Low value={leg.metrics.minPortalTempC}/></span>
  </div>;
}

function Summary({out,back,trip,selection}:{out:WindowDecision;back:WindowDecision;trip:Journey;selection?:TripSelection | undefined}) {
  const sameDay = out.windowDate === back.windowDate;
  const gap = sameDay ? (back.slot-out.slot-1)*3 : nightsBetween(out.windowDate, back.windowDate);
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
      <div className="stay"><span className="itineraryGap" data-zero={sameDay && back.slot-out.slot===1}><Clock3 size={14}/>
        {sameDay ? (gap === 0 ? "Back-to-back · 0h gap" : gap+"h forecast-window gap") : nightLabel(gap)+" · overnight"}
      </span></div>
      <Leg leg={back} route={trip.inbound} label="Return"/>
    </div>
    <div className={"takeaway " + note.tone}>
      {note.tone === "clear" ? <Check size={17}/> : <TriangleAlert size={17}/>}{note.text}
    </div>
    {sameDay
      ? <p className="plannerGapNote">Allow time for both drives when planning your stop in {trip.destination}.</p>
      : <p className="plannerGapNote overnightNote">{OVERNIGHT_NOTE}</p>}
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
  const nights = nightsBetween(pair.out.windowDate, pair.back.windowDate);
  const gapLabel = nights > 0 ? nightLabel(nights) + " overnight" :
    pair.gap === 0 ? "Back-to-back" : pair.gap + "h between windows";
  return <>
    <span>{dayLabel(pair.out.windowDate)} · {windows[pair.out.slot]!.time} → {dayLabel(pair.back.windowDate)} · {windows[pair.back.slot]!.time}</span>
    <span>{pair.swing === undefined ? "No earlier forecasts" : pair.swing.toFixed(2)+" cm total change"} · {gapLabel} · {pair.cautions ? pair.cautions+" CAUTION" : "Both GO"}</span>
  </>;
}

export function Planner({model,trip,back,setBack,context}:Props) {
  const [minimumGap,setMinimumGap] = useState(0);
  const [minimumStay,setMinimumStay] = useState(0);
  const [driveHours,setDriveHours] = useState(0);
  const [pickedDate,setPickedDate] = useState<string | undefined>(() => context?.selection.returnDate);
  const {head,slot} = model;
  const live = model.mode === "LIVE";
  const outboundKey = (head?.windowDate ?? "") + ":" + model.slot;
  const outboundRef = useRef(outboundKey);
  useEffect(()=>{
    if (outboundRef.current === outboundKey) return;
    outboundRef.current = outboundKey;
    setPickedDate(context?.selection.returnDate);
  },[outboundKey, context?.selection.returnDate]);
  const requestedReturnDate = context?.selection.returnDate;
  useEffect(()=>{
    if (requestedReturnDate) setPickedDate(requestedReturnDate);
  },[requestedReturnDate]);
  if (!head) return <section className="panel planner">{model.busy || "No forecast available."}</section>;
  const date = head.windowDate;
  const selectedReturnDate = live && pickedDate && pickedDate >= date && (pickedDate === date || model.dates.includes(pickedDate))
    ? pickedDate : date;
  const returnDays:ReturnDay[] = live ? model.dates.filter(d=>d>date).map(d=>{
    const dayHead:Head | null = model.horizon[model.dates.indexOf(d)] ?? null;
    if (!dayHead || !dayHead.windows?.length)
      return { date:d, available:false, issue:"missing", legs:[] };
    const legs = dayHead.windows.map(leg=>({...leg, ...evaluateCorridorForVehicle(leg, model.vehicle)}));
    const mismatch = dayHead.mode !== head.mode || dayHead.windowDate !== d || dayHead.runTimeUtc !== head.runTimeUtc ||
      dayHead.windows.some(leg=>leg.mode !== head.mode || leg.windowDate !== d || leg.runTimeUtc !== head.runTimeUtc);
    if (dayHead.isStale) return { date:d, available:false, issue:"stale", legs };
    if (mismatch) return { date:d, available:false, issue:"mismatch", legs };
    return { date:d, available:true, issue:null, legs };
  }) : [];
  const isOvernight = live && selectedReturnDate !== date;
  const selectedFuture = isOvernight ? returnDays.find(day=>day.date===selectedReturnDate) : undefined;
  const returnLegs:WindowDecision[] = isOvernight ? (selectedFuture?.available ? selectedFuture.legs : []) : head.windows;
  const disabled = !!model.busy || model.playingRuns || !!context?.preview;
  const {available,pairs,earliest,steady,more,recommended} = planPairs(
    head.windows, model.now, head.isStale, minimumGap, minimumStay, driveHours, returnLegs
  );
  const slotPairs = pairs.filter(pair=>pair.out.slot===slot && pair.out.windowDate===date);
  const suitableSlotPairs = slotPairs.filter(pair=>!pair.trap);
  const requestedDate = context?.selection.returnDate;
  const requestedSlot = context ? context.selection.returnSlot : back;
  const selected = context
    ? (requestedDate !== undefined && requestedSlot !== undefined
        ? slotPairs.find(pair=>pair.back.windowDate===requestedDate && pair.back.slot===requestedSlot)
        : undefined)
    : suitableSlotPairs.find(pair=>pair.back.slot===requestedSlot) ?? suitableSlotPairs[0];
  const preferredSlotPair = [...suitableSlotPairs].sort((a,b)=>
    a.cautions-b.cautions || Number(a.gap===0)-Number(b.gap===0) ||
    (a.swing ?? Infinity)-(b.swing ?? Infinity) ||
    a.out.windowDate.localeCompare(b.out.windowDate) || a.out.slot-b.out.slot ||
    a.back.windowDate.localeCompare(b.back.windowDate) || a.back.slot-b.back.slot
  )[0];
  const suggestedPair = isOvernight ? preferredSlotPair ?? recommended : recommended;
  const seen = new Set([suggestedPair]);
  const alternatives = [
    {label:"Earliest departure",pair:earliest},
    {label:"Steadiest",pair:steady},
    {label:"Longest gap",pair:more}
  ].flatMap(({label,pair})=>{
    if (!pair || pair.trap || seen.has(pair)) return [];
    seen.add(pair);
    return [{label,pair}];
  });
  const firstReturn = eligibleWindows(head.windows, model.now, head.isStale)[0];
  const paused = context?.preview ? "Return check paused while viewing an earlier forecast." :
    head.isStale ? "Return check paused until a fresh forecast is available." :
    model.elapsed ? "Return check paused. Select an upcoming outbound window." :
    head.signal==="HOLD" ? "Outbound is on hold. This trip is unsuitable even if the return is GO. Select another departure." : undefined;
  const issueText = isOvernight
    ? selectedFuture?.issue === "stale" ? `Return forecast for ${dayLabel(selectedReturnDate)} is stale. Choose another return date.`
      : selectedFuture?.issue === "mismatch" ? `Return forecast for ${dayLabel(selectedReturnDate)} is from a different model run. Choose another date.`
      : selectedFuture?.issue === "missing" || !selectedFuture ? `Return forecast for ${dayLabel(selectedReturnDate)} is unavailable. Choose another date.`
      : undefined
    : undefined;
  const emptyReason = head.isStale ? "Wait for a fresh forecast before planning a round trip." :
    issueText ? issueText :
    minimumStay > 0 && !driveHours ? "Enter your estimated driving time for both legs so we can allow for your stay." :
    available.length && !pairs.length ? (isOvernight
      ? "No overnight round trip leaves that much time between crossings. Try a shorter gap or another date."
      : "No round trip leaves that much time between crossings. Try a shorter gap or another day.") :
    pairs.length && !earliest ? "The weather could worsen before you get back. Try a different day." :
    !available.length ? (isOvernight
      ? "We couldn’t find a round trip for this return date. Try another day."
      : "We couldn’t find a round trip for this date. Try another day.") : undefined;
  const sameDayMissing = live && !paused && selectedReturnDate === date && !suitableSlotPairs.length;
  let sameDayReason:string | undefined;
  if (sameDayMissing) {
    const laterWindows = head.windows.filter(leg=>leg.slot > slot);
    if (!laterWindows.length) {
      sameDayReason = "Last departure window. No later crossing today.";
    } else {
      const eligibleLater = laterWindows.filter(leg=>leg.signal !== "HOLD" && canPlan(leg, model.now, head.isStale));
      if (!eligibleLater.length) {
        sameDayReason = laterWindows.some(leg=>leg.signal==="HOLD")
          ? "No later crossing today is available. Later windows are on HOLD."
          : "No later crossing today is still available to plan.";
      } else {
        const unconstrained = planPairs(head.windows, model.now, head.isStale, 0, 0, undefined, head.windows).pairs
          .filter(pair=>pair.out.slot===slot && pair.out.windowDate===date);
        if (unconstrained.length && unconstrained.every(pair=>pair.trap)) {
          sameDayReason = "No safe later return today. Later crossings carry a return-trap warning.";
        } else if (minimumStay > 0 && !driveHours) {
          sameDayReason = "Enter your estimated driving time for both legs to check a later return today.";
        } else if (unconstrained.length) {
          sameDayReason = "No later return today meets your gap and stay constraints.";
        } else {
          sameDayReason = "No later crossing today is available for this departure.";
        }
      }
    }
  }
  let futureReturnDate:string | undefined;
  if (sameDayMissing) {
    for (const day of returnDays) {
      if (!day.available) continue;
      const candidate = planPairs(head.windows, model.now, head.isStale, minimumGap, minimumStay, driveHours, day.legs);
      if (candidate.pairs.some(pair=>!pair.trap && pair.out.slot===slot && pair.out.windowDate===date && pair.back.windowDate===day.date)) {
        futureReturnDate = day.date;
        break;
      }
    }
  }
  const horizonLimit = "Later dates are outside the current forecast.";
  function chooseReturn(backDate:string, nextSlot:number) {
    if (context) context.setReturn(backDate,nextSlot);
    else setBack(nextSlot);
  }
  function apply(pair:Pair) {
    const now=Date.now();
    if (disabled || head?.isStale || !head || pair.trap || !pairs.includes(pair) ||
        !canPlan(pair.out,now) || !canPlan(pair.back,now)) return;
    model.setSlot(pair.out.slot);
    chooseReturn(pair.back.windowDate,pair.back.slot);
  }
  function planReturnOnly() {
    if (!context || !firstReturn) return;
    context.resume({mode:context.selection.mode,date:firstReturn.windowDate,slot:firstReturn.slot,
      vehicle:context.selection.vehicle,direction:trip.reversed ? "MANALI_TO_SISSU" : "SISSU_TO_MANALI"});
  }
  const ribbonPair = !paused && selected && selected.out.windowDate === selected.back.windowDate && selected.out.windowDate === date
    ? { out: selected.out.slot, back: selected.back.slot } : null;
  return <section className="panel planner" aria-label="Round-trip planner">
    <div className="plannerHeader">
      <div className="passRoadTitle"><PassRoad slot={slot} reversed={trip.reversed}/><h2>Plan your round trip</h2></div>
      <p>{trip.outbound} · {new Date(head.windowDate+"T00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",timeZone:"UTC"})} · {model.vehicle} · All times IST</p>
    </div>
    {live && <div className="returnDateRow" role="group" aria-label="Return on">
      <span className="returnDateLabel"><CalendarDays size={15} aria-hidden="true"/>Return on</span>
      <div className="returnDateOptions">
        <button type="button" aria-pressed={selectedReturnDate === date} disabled={disabled || head.isStale}
          onClick={()=>setPickedDate(date)}>Same day</button>
        {returnDays.map(day=>{
          const nights = nightsBetween(date, day.date);
          const reason = day.issue === "stale" ? "Stale forecast" :
            day.issue === "mismatch" ? "Different forecast run" : day.issue === "missing" ? "Forecast unavailable" : undefined;
          return <button key={day.date} type="button" aria-pressed={selectedReturnDate === day.date}
            disabled={disabled || !day.available} title={reason}
            onClick={()=>setPickedDate(day.date)}>{dayLabel(day.date)} · {nightLabel(nights)}</button>;
        })}
      </div>
    </div>}
    <div className="plannerConstraints">
      <label>Minimum gap between windows
        <select value={minimumGap} onChange={event=>setMinimumGap(Number(event.target.value))}>
          <option value={0}>Any gap</option><option value={3}>3 hours</option><option value={6}>6 hours</option>
        </select>
      </label>
      <label>Minimum time at {trip.destination}
        <select value={minimumStay} onChange={event=>setMinimumStay(Number(event.target.value))}>
          <option value={0}>No minimum</option><option value={1}>1 hour</option><option value={3}>3 hours</option><option value={6}>6 hours</option>
        </select>
      </label>
      {minimumStay>0 && <label>Estimated driving time · both ways
        <select value={driveHours} onChange={event=>setDriveHours(Number(event.target.value))}>
          <option value={0}>Choose total time</option>
          {[1,1.5,2,2.5,3,3.5,4,4.5,5,6].map(h=><option key={h} value={h}>{h} {h===1?"hour":"hours"}</option>)}
        </select>
      </label>}
      {context && <button type="button" disabled={disabled || !firstReturn} onClick={planReturnOnly}>Already in {trip.destination}? Plan return only</button>}
    </div>
    {!context?.preview && <div className="pairPick" aria-live="polite">
      {suggestedPair ? <>
        <div>
          <h3>{selected===suggestedPair ? "Your round trip" : "Suggested round trip"} · {model.vehicle==="2WD"?"2WD":"4×4"}</h3>
          <div className="pairTimes">
            {[suggestedPair.out,suggestedPair.back].map((leg,i)=><div key={leg.windowDate+"-"+leg.slot}>
              <span>{i===0?trip.outbound:trip.inbound} · {dayLabel(leg.windowDate)}</span>
              <strong>{windows[leg.slot]!.time}</strong> <b data-risk={leg.signal}>{leg.signal}</b>
            </div>)}
          </div>
          <p>{suggestedPair.cautions===0 ? "Both windows have a GO forecast." :
            suggestedPair.cautions===2 ? "Both crossings need caution." :
              suggestedPair.out.signal==="CAUTION" ? "Use caution on the way out." : "Use caution on the return."}{" "}
            {suggestedPair.back.windowDate !== suggestedPair.out.windowDate
              ? `Overnight return · ${nightLabel(nightsBetween(suggestedPair.out.windowDate, suggestedPair.back.windowDate))}.`
              : suggestedPair.gap===0 ? "Back-to-back windows leave no separate time for a stop." :
                minimumStay>0 ? `About ${suggestedPair.gap-driveHours} h left for your stay using your drive estimate.` :
                  `${suggestedPair.gap} h between windows, including driving time.`}</p>
          <p>{suggestedPair.back.windowDate !== suggestedPair.out.windowDate
            ? "Check road restrictions before both legs."
            : "Check road access before leaving."}</p>
        </div>
        {selected!==suggestedPair && <button type="button" disabled={disabled} onClick={()=>apply(suggestedPair)}>Use both times</button>}
      </> : sameDayReason ? <><div><h3>No same-day return</h3><p>{sameDayReason}</p>{!futureReturnDate && <p>{horizonLimit}</p>}</div>{futureReturnDate && <button type='button' disabled={disabled} onClick={()=>setPickedDate(futureReturnDate)}>View returns on {dayLabel(futureReturnDate)}</button>}</> : <div><h3>No matching round trip</h3><p>{emptyReason}</p></div>}
    </div>}
    <DaylightRibbon head={head} activeSlot={slot} destination={trip.destination}
      disabled={!!model.busy || model.playingRuns || !!context?.preview} onChoose={next=>model.setSlot(next)}
      pair={ribbonPair}/>
    <h3 className="legHeading">Outbound <span>{trip.outbound} · {dayLabel(date)}</span></h3>
    <div className="slots" role="group" aria-label={"Outbound · " + trip.outbound}>
      {head.windows.map(leg=><WindowCard key={leg.slot} leg={leg} model={model}/>)}
    </div>
    {model.choices && model.choices.history===undefined && <p>{model.remaining ?
      "No recommendation for the remaining windows." : "No upcoming windows left for this date."} Check current road restrictions.</p>}
    {!context?.preview && alternatives.length>0 && <div className="plannerTrades" aria-label="Other round trips">
      {alternatives.map(({label,pair})=><div key={label}>
        <b>{label}</b><PairDetails pair={pair}/>
        <button disabled={disabled} onClick={()=>apply(pair)} aria-label={"Choose "+label.toLowerCase()}>Choose these times</button>
      </div>)}
    </div>}
    <div className="returnLine">
      <h3>Return trip <span>({trip.inbound})</span> <span className="returnHeadingDate">{dayLabel(selectedReturnDate)}</span></h3>
      {!!suitableSlotPairs.length && !paused && <div role="group" aria-label="Return window" className="returnPills">
        {suitableSlotPairs.map(({back:d})=><button key={d.windowDate+"-"+d.slot} className={d.signal}
          aria-pressed={selected?.back.windowDate===d.windowDate && selected?.back.slot===d.slot}
          title={dayLabel(d.windowDate)+" · "+windows[d.slot]!.time}
          disabled={disabled} onClick={()=>chooseReturn(d.windowDate,d.slot)}>
          {windows[d.slot]!.time}<span><i/>{d.signal}</span>
        </button>)}
      </div>}
      {context && requestedSlot!==undefined && <button className="clearReturn" disabled={disabled} onClick={()=>context.setReturn(null)}>Clear return</button>}
    </div>
    {paused ? <div className="tripNote" role="status">{paused}</div> :
      !selected ? (sameDayReason && !suggestedPair ? null : sameDayReason ? <div className="tripNote returnChoice" role="status">
        <p>{sameDayReason}</p>
        {futureReturnDate
          ? <button type="button" className="viewReturns" disabled={disabled} onClick={()=>setPickedDate(futureReturnDate)}>View returns on {dayLabel(futureReturnDate)}</button>
          : <p className="horizonLimit">{horizonLimit}</p>}
      </div> :
      <div className="tripNote" role="status">
        {context && requestedSlot!==undefined && requestedDate===selectedReturnDate
          ? "Selected return cannot be revalidated for this departure and your constraints. Choose another return or clear it."
          : emptyReason ?? (requestedSlot!==undefined && context
            ? `Select a return window on ${dayLabel(selectedReturnDate)} or apply a round-trip option.`
            : suitableSlotPairs.length ? "Select a return window or apply a round-trip option." :
              "No eligible return follows this departure. Select an earlier departure or another date.")}
      </div>) :
      <Summary out={selected.out} back={selected.back} trip={trip} selection={context?.selection}/>}
    <details className="ranking">
      <summary><Info size={15}/>How windows are ranked</summary>
      <p>We skip crossings that have started, times marked HOLD and trips where the return looks risky. We prefer fewer CAUTION windows, then a gap for a stop, then smaller known changes in the snow forecast. Earlier times break ties.</p>
      <p>Revision swing totals the absolute snowfall changes at the most variable checkpoint. Net change compares only the first and last runs.</p>
      <p>For a minimum stay, we subtract your estimated driving time for both legs from the gap between windows. Delays can shorten your stay in {trip.destination}.</p>
    </details>
  </section>;
}
