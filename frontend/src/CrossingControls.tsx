import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { windowPhase, windows } from "@passshift/shared/driver";
import { evaluateCorridorForVehicle } from "@passshift/shared/traveler";
import { Modal } from "./Details";
import { watchWindow } from "./api";
import type { Corridor } from "./useCorridor";
import { dayLabel, phaseLabel } from "./corridorPresentation";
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
    <button aria-label="Previous crossing window" disabled={disabled || slot===0} onClick={()=>choose(slot-1)}><span aria-hidden="true">‹</span></button>
    <button ref={control} aria-label={"Crossing window, "+selectedLabel} aria-expanded={open} aria-haspopup="listbox"
      aria-controls={open ? "window-options" : undefined} disabled={disabled} onClick={()=>setOpen(!open)}>
      <span className="windowTime">{selectedTime}</span>{head && <span className="windowIst"> IST</span>} <ChevronDown size={16} aria-hidden="true"/>
    </button>
    <button aria-label="Next crossing window" disabled={disabled || slot===windows.length-1} onClick={()=>choose(slot+1)}><span aria-hidden="true">›</span></button>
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
        const peak = forecast ? Math.max(...forecast.windows.map(window=>window.metrics.maxPortalSnowfallCm)) : null;
        const peakLabel = activePreview ? "Past forecast" : peak !== null ? `Day high ${peak.toFixed(2)} cm` : "No data";
        return <button key={date} type="button" className="dayCard" title={`${name} ${calendar} · selected ${selectedWindow?.time ?? "window"}: ${status} · ${peakLabel}`}
          disabled={!!model.busy} aria-pressed={model.day===index} data-risk={signal}
          aria-label={`${name} ${calendar} · selected ${selectedWindow?.time ?? "window"} window: ${status} · ${peakLabel}`}
          onClick={()=>model.selectDay(index)}>
          <span className="dayCardLeft">
            <b className="dayCardName">{name}</b><span className="dayCardDate">{calendar}</span>
          </span>
          <span className="dayCardRight">
            <span className="dayCardStatus"><i aria-hidden="true"/>{status}</span>
            <small>{peakLabel}</small>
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

export function Watch({model,close}:{model:Corridor;close:()=>void}) {
  const [state,setState] = useState("");
  const [pending,setPending] = useState(false);
  const replay = model.mode==="REPLAY" && !!model.session;
  return <Modal title="Watch window" close={close} action={null}>
    <form className="watchForm" onSubmit={async event=>{
      event.preventDefault();
      if (!model.head || (model.mode!=="LIVE" && !replay)) return;
      const fields = new FormData(event.currentTarget);
      const email = String(fields.get("email") ?? "").trim();
      setPending(true);
      setState("");
      try {
        const result = await watchWindow({mode:replay ? "REPLAY" : "LIVE",date:model.head.windowDate,window:windows[model.slot]!.id,
          preDeparture:true,channel:replay ? "test" : "email",...(replay ? {replayId:model.session!} : {email})});
        setState(replay
          ? "Replay watch registered in the test sink."
          : result.localFixture || result.source === "LOCAL_FIXTURE"
            ? "Local fixture: watch request recorded. No email or SNS confirmation was sent."
            : result.status === "TEST_SINK"
              ? "Watch request captured in the test sink. No email was sent."
              : result.status === "CONFIRMATION_REQUIRED"
                ? "Watch registered. Confirm the Amazon SNS subscription from your inbox."
                : "Watch registered. Check your inbox for confirmation from Amazon SNS.");
      } catch (error) {
        setState(error instanceof Error ? error.message : "Unable to register the watch.");
      } finally { setPending(false); }
    }}>
      <p>Pre-departure alert while parked with signal — not an in-car alert.</p>
      <p>{model.head?.windowDate} · {windows[model.slot]!.time} IST</p>
      {replay ? <p>Isolated replay test sink</p> : <label>Email address <input name="email" type="email" autoComplete="email" required/></label>}
      <label><input type="checkbox" required/> I opt in to alerts for this crossing window.</label>
      <button type="submit" disabled={pending}>{pending ? "Registering…" : "Register watch"}</button>
      {state && <p role="status">{state}</p>}
    </form>
  </Modal>;
}
