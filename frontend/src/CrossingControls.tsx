import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { windowPhase, windows } from "@passshift/shared/driver";
import { Modal } from "./Details";
import { watchWindow } from "./api";
import type { Corridor } from "./useCorridor";
import { dayLabel, dayRisk, daySignal, phaseLabel } from "./corridorPresentation";
import "./crossing-controls.css";

export function WindowPicker({model,choose,lang="en"}:{model:Corridor;choose:(slot:number)=>void;lang?:"en"|"hi"}) {
  const [open,setOpen] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLButtonElement>(null);
  const {slot, playingRuns, head, choices} = model;
  const disabled=playingRuns || !!model.busy || !head;
  const selectedTime=head ? windows[slot]!.time+" IST" : lang==="hi" ? "समय अनुपलब्ध" : "Window unavailable";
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
    <button aria-label="Previous crossing window" disabled={disabled || slot===0} onClick={()=>choose(slot-1)}>‹</button>
    <button ref={control} aria-label={"Crossing window, "+selectedTime} aria-expanded={open} aria-haspopup="listbox"
      aria-controls={open ? "window-options" : undefined} disabled={disabled} onClick={()=>setOpen(!open)}>
      {selectedTime} <ChevronDown size={16} aria-hidden="true"/>
    </button>
    <button aria-label="Next crossing window" disabled={disabled || slot===windows.length-1} onClick={()=>choose(slot+1)}>›</button>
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
        const phase=forecast && phaseLabel(windowPhase(forecast,model.now),lang);
        return <button key={window.id} type="button" role="option" aria-selected={index===slot} tabIndex={-1}
        onClick={()=>{choose(index);close();}}>
        <span aria-hidden="true">{["◒","◐","☀","◓"][index]}</span><span>{window.time} IST</span>
        {head?.windows[index] && <><i className="statusDot" data-signal={head.isStale ? undefined : head.windows[index]!.signal}
          aria-hidden="true"/><span className="windowRisk">{head.isStale ? "Stale" : head.windows[index]!.signal}</span></>}
        {phase && <span className="windowPhase">{phase}</span>}
        {index===choices?.history && <small>Best</small>}
      </button>; })}
    </div>}
  </div>;
}

export function Horizon({model,lang="en"}:{model:Corridor;lang?:"en"|"hi"}) {
  return <div className="datePills forecastDates" role="group" aria-label="Live forecast dates">
    {model.dates.map((date,index)=>{
      const forecast = model.horizon[index];
      const {name,calendar}=dayLabel(date,index,lang);
      const risk=dayRisk(forecast,model.vehicle,lang);
      const riskState=daySignal(forecast,model.vehicle);
      return <button key={date} title={date} disabled={!!model.busy} aria-pressed={model.day===index} data-risk={riskState} onClick={()=>model.selectDay(index)}>
        <span className="dateName">{name} <span>{calendar}</span></span>
        <span className="dateRisk">{risk}</span>
      </button>;
    })}
  </div>;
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
        await watchWindow({mode:replay ? "REPLAY" : "LIVE",date:model.head.windowDate,window:windows[model.slot]!.id,
          preDeparture:true,channel:replay ? "test" : "email",...(replay ? {replayId:model.session!} : {email})});
        setState(replay ? "Replay watch registered in the test sink." : "Watch registered. Confirm the Amazon SNS subscription from your inbox.");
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
