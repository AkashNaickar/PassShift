import { useEffect, useRef, useState } from "react";
import { ChevronDown, ArrowLeft, ArrowRight } from "lucide-react";
import { canPlan, tripReturn, windowPhase, windows } from "@passshift/shared/driver";
import { evaluateCorridorForVehicle } from "@passshift/shared/traveler";
import { Modal } from "./Details";
import { watchWindow } from "./api";
import type { Corridor } from "./useCorridor";
import { dayLabel, phaseLabel } from "./corridorPresentation";
import { Bhalu } from "./Bhalu";
import { journey } from "./journey";
import type { TripSelection } from "./tripContext";
import "./crossing-controls.css";

function slotSignal(
  day: {isStale?:boolean;mode?:string} | null | undefined,
  leg: Parameters<typeof evaluateCorridorForVehicle>[0] | null | undefined,
  phase: ReturnType<typeof windowPhase> | undefined,
  vehicle: Parameters<typeof evaluateCorridorForVehicle>[1]
) {
  if (day?.isStale) return "STALE";
  if (!leg) return "NONE";
  if (day?.mode === "LIVE" && (phase === "STARTED" || phase === "ENDED")) return "REVIEW";
  return evaluateCorridorForVehicle(leg, vehicle).signal;
}

export function WindowPicker({model,choose,lang="en"}:{model:Corridor;choose:(slot:number)=>void;lang?:"en"|"hi"}) {
  const [open,setOpen] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLButtonElement>(null);
  const {slot, playingRuns, head, choices} = model;
  const disabled=playingRuns || !!model.busy || !head;
  const selectedTime=head ? windows[slot]!.time : lang==="hi" ? "समय अनुपलब्ध" : "Window unavailable";
  const selectedLabel=head ? selectedTime+" IST" : selectedTime;
  useEffect(()=>{ if (disabled) setOpen(false); },[disabled]);
  useEffect(()=>{
    if (!open) return;
    popup.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
    const outside = (event:PointerEvent)=>{
      if (!(event.target instanceof Node) || control.current?.contains(event.target) || popup.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown",outside);
    return ()=>document.removeEventListener("pointerdown",outside);
  },[open]);
  function close() {
    setOpen(false);
    control.current?.focus();
  }
  return <div className="windowStepper" data-slot={slot}>
    <button aria-label="Previous crossing window" disabled={disabled || slot===0} onClick={()=>choose(slot-1)}><ArrowLeft size={23} strokeWidth={2.2} aria-hidden="true"/></button>
    <button ref={control} aria-label={"Crossing window, "+selectedLabel} aria-expanded={open} aria-haspopup="listbox"
      aria-controls={open ? "window-options" : undefined} disabled={disabled} onClick={()=>setOpen(!open)}>
      {head && <span className="windowPeriod">
        {(lang==="hi" ? ["भोर","सुबह","दोपहर","शाम"] : ["Dawn","Morning","Midday","Afternoon"])[slot]} · IST
        <ChevronDown size={13} aria-hidden="true"/>
      </span>}
      <span className="windowTime">{selectedTime}</span>
    </button>
    <button aria-label="Next crossing window" disabled={disabled || slot===windows.length-1} onClick={()=>choose(slot+1)}><ArrowRight size={23} strokeWidth={2.2} aria-hidden="true"/></button>
    <span className="kulluPatti" aria-hidden="true"/>
    {open && <div ref={popup} id="window-options" className="windowOptions" role="listbox" aria-label="Crossing windows"
      onBlur={event=>{ if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget!==control.current) setOpen(false); }}
      onKeyDown={event=>{
        const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]'));
        const current = options.findIndex(option=>option===document.activeElement);
        const offset = event.key==="ArrowDown" ? 1 : event.key==="ArrowUp" ? -1 : 0;
        if (event.key==="Escape") { event.preventDefault(); close(); }
        if (offset || event.key==="Home" || event.key==="End") {
          event.preventDefault();
          options[event.key==="Home" ? 0 : event.key==="End" ? options.length-1 : (current+offset+options.length)%options.length]?.focus();
        }
      }}>
      {windows.map((window,index)=>{ const forecast=head?.windows[index];
        const rawPhase=forecast ? windowPhase(forecast,model.now) : undefined;
        const phase=rawPhase && phaseLabel(rawPhase,lang);
        const signal=slotSignal(head,forecast,rawPhase,model.vehicle);
        return <button key={window.id} type="button" role="option" aria-selected={index===slot} tabIndex={-1}
        onClick={()=>{choose(index);close();}}>
        <span aria-hidden="true">{["◒","◐","☀","◓"][index]}</span><span>{window.time} IST</span>
        {forecast && <><i className="statusDot" data-signal={signal==="STALE" ? undefined : signal}
          aria-hidden="true"/><span className="windowRisk">{signal==="STALE" ? "Stale" : signal}</span></>}
        {phase && <span className="windowPhase">{phase}</span>}
        {index===choices?.history && <small>Best</small>}
      </button>; })}
    </div>}
  </div>;
}

export function Horizon({model,previewSignal,lang="en"}:{model:Corridor;previewSignal?:string|undefined;lang?:"en"|"hi"}) {
  const selectedWindow = windows[model.slot];
  return <section className="threeDayStrip" aria-label="3-day forecast switcher">
    <div className="datePills forecastDates" role="group" aria-label="Live forecast dates">
      {model.dates.map((date,index)=>{
        const forecast = model.horizon[index];
        const {name,calendar}=dayLabel(date,index,lang);
        const leg = forecast?.windows[model.slot];
        const phase = forecast && leg ? windowPhase({ ...leg, mode: forecast.mode, windowDate: forecast.windowDate }, model.now) : undefined;
        const activePreview = index===model.day && previewSignal;
        const signal = activePreview ? previewSignal : slotSignal(forecast,leg,phase,model.vehicle);
        const status = signal==="NONE" ? (lang==="hi" ? "अनुपलब्ध" : "Unavailable")
          : signal==="STALE" ? (lang==="hi" ? "पुराना" : "Stale") : signal;
        const snow = leg?.metrics.maxPortalSnowfallCm;
        const showSnow = !activePreview && snow!==undefined;
        const snowLabel = activePreview ? "Past forecast" : snow===undefined ? "No data" :
          snow===0 ? "No portal snow" : snow.toFixed(2)+" cm snow";
        const snowDetail = showSnow ? `Portal snow for this window: ${snow.toFixed(2)} cm` : snowLabel;
        return <button key={date} type="button" className="dayCard" title={`${name} ${calendar} · selected ${selectedWindow?.time ?? "window"}: ${status} · ${snowDetail}`}
          disabled={!!model.busy} aria-pressed={model.day===index} data-risk={signal}
          aria-label={`${name} ${calendar} · selected ${selectedWindow?.time ?? "window"} window: ${status} · ${snowDetail}`}
          onClick={()=>model.selectDay(index)}>
          <span className="dayCardLeft">
            <b className="dayCardName">{name}</b><span className="dayCardDate">{calendar}</span>
          </span>
          <span className="dayCardRight">
            <span className="dayCardStatus">{status}</span>
          </span>
        </button>;
      })}
    </div>
  </section>;
}

export function ShortcutHelp({close}:{close:()=>void}) {
  return <Modal title="Keyboard shortcuts" close={close} action={null}>
    <dl className="shortcutList">{[["123","Choose forecast mode"],["←→","Step through forecast history"],
      ["R","Swap travel direction"],["V","Switch vehicle profile"],["L","Toggle Latest only"],["?","Show shortcuts"]].map(([key,action])=>
      <div key={key}><dt>{Array.from(key!,k=><kbd key={k}>{k}</kbd>)}</dt><dd>{action}</dd></div>
    )}</dl>
  </Modal>;
}

function tripDateLabel(date:string) {
  const parsed = Date.parse(date+"T00:00:00Z");
  return Number.isFinite(parsed)
    ? new Date(parsed).toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short",year:"numeric",timeZone:"UTC"})
    : "";
}

export function Watch({model,selection,preview=false,close}:{
  model:Corridor;selection:TripSelection;preview?:boolean;close:()=>void;
}) {
  const [state,setState] = useState("");
  const [pending,setPending] = useState(false);
  const [includeReturn,setIncludeReturn] = useState(false);
  const replay = model.mode === "REPLAY" && !!model.session;
  const trip = journey(selection.direction);
  const outboundWindow = windows[selection.slot];
  const outboundForecast = model.head?.windows[selection.slot];
  const liveMode = model.mode === "LIVE" && selection.mode === "LIVE";
  const outboundReady = liveMode && !preview && !!model.head && model.head.mode === "LIVE" &&
    model.head.windowDate === selection.date && !model.head.isStale && !model.busy && !model.playingRuns &&
    !!outboundWindow && !!outboundForecast && outboundForecast.mode === "LIVE" &&
    outboundForecast.windowDate === selection.date && outboundForecast.slot === selection.slot &&
    canPlan(outboundForecast, model.now) && model.dates.includes(selection.date) &&
    (selection.vehicle === "2WD" || selection.vehicle === "4X4") &&
    (selection.direction === "MANALI_TO_SISSU" || selection.direction === "SISSU_TO_MANALI");
  const returnDate = selection.returnDate;
  const returnSlot = selection.returnSlot;
  const returnWindow = returnSlot === undefined ? undefined : windows[returnSlot];
  const outboundHead = model.published ?? model.head;
  const returnHead = returnDate
    ? (returnDate === selection.date ? outboundHead : model.horizon.find(candidate => candidate?.windowDate === returnDate))
    : null;
  const returnLeg = returnSlot === undefined ? undefined : returnHead?.windows[returnSlot];
  let validReturn = false;
  if (outboundReady && outboundForecast && returnDate && returnSlot !== undefined && returnWindow && returnHead && returnLeg && outboundHead) {
    validReturn = returnHead.mode === "LIVE" && returnHead.windowDate === returnDate && !returnHead.isStale &&
      returnHead.runTimeUtc === outboundHead.runTimeUtc &&
      returnLeg.mode === "LIVE" && returnLeg.windowDate === returnDate && returnLeg.slot === returnSlot &&
      returnLeg.runTimeUtc === returnHead.runTimeUtc &&
      canPlan(returnLeg, model.now, returnHead.isStale) &&
      tripReturn(outboundForecast, returnLeg);
  }
  const replayReady = replay && !preview && !!model.head;
  const canSubmit = replayReady || outboundReady;
  const includeReturnChecked = validReturn && includeReturn;
  const dateLabel = tripDateLabel(selection.date);
  const returnDateLabel = returnDate ? tripDateLabel(returnDate) : "";
  const vehicleLabel = selection.vehicle === "4X4" ? "4×4" : "2WD";
  const unavailable = preview ? "Exit preview to set a watch."
    : canSubmit ? ""
    : model.mode !== "LIVE" && !replay ? "Watches are available for LIVE trips and isolated replay test sessions."
    : model.head?.isStale ? "Wait for a fresh forecast before watching this trip."
    : model.busy || model.playingRuns ? "Wait for the forecast to finish loading."
    : liveMode && (!outboundForecast || !canPlan(outboundForecast, model.now)) ? "Select an upcoming LIVE crossing window to watch this trip."
    : "This trip can’t be watched right now.";
  return <Modal title="Trip Guardian" close={close} action={null}>
    <form className="watchForm tripGuardianForm" onSubmit={async event=>{
      event.preventDefault();
      if (pending || !canSubmit) return;
      const fields = new FormData(event.currentTarget);
      const email = String(fields.get("email") ?? "").trim();
      setPending(true);
      setState("");
      try {
        const withReturn = outboundReady && validReturn && includeReturn;
        const result = replay
          ? await watchWindow({mode:"REPLAY",date:model.head!.windowDate,window:windows[model.slot]!.id,
              preDeparture:true,channel:"test",replayId:model.session!})
          : await watchWindow({
              mode:"LIVE",date:selection.date,window:outboundWindow!.id,
              vehicle:selection.vehicle,direction:selection.direction,leg:"outbound",
              ...(withReturn && returnDate && returnWindow ? {returnDate,returnWindow:returnWindow.id} : {}),
              preDeparture:true,channel:"email",email,
            });
        setState(replay
          ? "Replay watch registered in the test sink."
          : result.localFixture || result.source === "LOCAL_FIXTURE"
            ? "Local fixture: watch request recorded. No email or SNS confirmation was sent."
            : result.status === "TEST_SINK"
              ? "Watch request captured in the test sink. No email was sent."
              : result.status === "CONFIRMATION_REQUIRED"
                ? "Watch request registered. Amazon SNS requires email confirmation before alerts can be sent."
                : "Watch request registered. Check your inbox for Amazon SNS confirmation. Delivery is not guaranteed.");
      } catch (error) {
        setState(error instanceof Error ? error.message : "Unable to register the watch.");
      } finally { setPending(false); }
    }}>
      <div className="tgIntro">
        <Bhalu size={54}/>
        <div className="tgIntroCopy">
          <p className="tgMeet">Meet Bhalu</p>
          <p className="tgLead">{replay
            ? "Capture a test alert if the forecast worsens. Bhalu will suggest a later crossing when possible. No email is sent."
            : "Get an email if the forecast worsens. Bhalu will suggest a later crossing when possible."}</p>
        </div>
      </div>
      <div className="tgItinerary" aria-label="Selected trip">
        <div className="tgItineraryRow">
          <b className="tgRoute">{trip.outbound}</b>
          <span className="tgVehicle">{vehicleLabel}</span>
        </div>
        <p className="tgWhen">
          <time dateTime={selection.date}>{dateLabel || "Date unavailable"}</time>
          {" · "}
          {outboundWindow ? `${outboundWindow.time} IST` : "Window unavailable"}
        </p>
      </div>
      {validReturn && returnDate && returnWindow && returnSlot !== undefined && <label className="tgChoice">
        <input type="checkbox" name="includeReturn" checked={includeReturnChecked} disabled={pending}
          onChange={event=>setIncludeReturn(event.target.checked)}/>
        <span className="tgChoiceBody">
          <span className="tgSr">Include return</span>
          <span className="tgItineraryRow">
            <b className="tgRoute">{trip.inbound}</b>
            <span className="tgVehicle">{vehicleLabel}</span>
          </span>
          <span className="tgWhen">
            <time dateTime={returnDate}>{returnDateLabel || "Date unavailable"}</time>
            {" · "}{returnWindow.time} IST
          </span>
        </span>
      </label>}
      {liveMode && !replay && !validReturn && (returnDate !== undefined || returnSlot !== undefined) &&
        <p className="tgHint">Selected return is not eligible for this watch.</p>}
      {replay ? <p className="tgHint">Isolated replay test sink</p> : <>
        <label className="tgEmail">Email address
          <input name="email" type="email" autoComplete="email" placeholder="you@example.com" required/>
        </label>
        <p className="tgHelper">Confirm the AWS email to start alerts. Delivery isn’t guaranteed.</p>
      </>}
      <label className="tgConsent"><input type="checkbox" name="consent" required/> {replay ? "Capture a test alert, no email." : "Email me about this trip."}</label>
      <p className="tgNote">Check before driving. Verify road access separately.</p>
      {unavailable && <p className="tgHint">{unavailable}</p>}
      <button type="submit" disabled={pending || !canSubmit}>{pending ? (replay ? "Capturing…" : "Registering…") : replay ? "Capture a test alert" : "Watch my trip"}</button>
      {state && <p role="status">{state}</p>}
    </form>
  </Modal>;
}
