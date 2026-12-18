import { useEffect, useRef, useState } from "react";
import { windows } from "@passshift/shared/driver";
import { Modal } from "./Details";
import { watchWindow } from "./api";
import type { Corridor } from "./useCorridor";

export function WindowPicker({model,choose}:{model:Corridor;choose:(slot:number)=>void}) {
  const [open,setOpen] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLButtonElement>(null);
  const {slot, playingRuns, head, choices} = model;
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
  return <div className="windowStepper">
    <button aria-label="Previous crossing window" disabled={playingRuns || slot===0} onClick={()=>choose(slot-1)}>‹</button>
    <button ref={control} aria-label={"Crossing window, "+windows[slot]!.time+" IST"} aria-expanded={open} aria-haspopup="listbox"
      aria-controls={open ? "window-options" : undefined} disabled={playingRuns} onClick={()=>setOpen(!open)}>{windows[slot]!.time} IST ⌄</button>
    <button aria-label="Next crossing window" disabled={playingRuns || slot===windows.length-1} onClick={()=>choose(slot+1)}>›</button>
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
      {windows.map((window,index)=><button key={window.id} type="button" role="option" aria-selected={index===slot} tabIndex={-1}
        onClick={()=>{choose(index);close();}}>
        <span aria-hidden="true">{["◒","◐","☀","◓"][index]}</span><span>{window.time} IST</span>
        {head?.windows[index] && <><i className="statusDot" data-signal={head.isStale ? undefined : head.windows[index]!.signal}
          aria-hidden="true"/><span className="sr-only">{head.isStale ? "Stale" : head.windows[index]!.signal}</span></>}
        {index===choices?.history && <small>Best</small>}
      </button>)}
    </div>}
  </div>;
}

export function Horizon({model}:{model:Corridor}) {
  return <div className="datePills" role="group" aria-label="Live forecast dates">
    {model.dates.map((date,index)=>{
      const forecast = model.horizon[index];
      const signal = forecast?.isStale ? "Stale" : forecast && ["HOLD","CAUTION","GO"].find(signal=>forecast.windows.some(window=>window.signal===signal));
      return <button key={date} title={date} disabled={!!model.busy} aria-pressed={model.day===index} onClick={()=>model.selectDay(index)}>
        <i className="statusDot" data-signal={signal ?? undefined} aria-hidden="true"/>
        {["Today","+1d","+2d"][index]}<span className="sr-only"> {date} · {signal || "No forecast"}</span>
      </button>;
    })}
  </div>;
}

export function ShortcutHelp({close}:{close:()=>void}) {
  return <Modal title="Keyboard shortcuts" close={close} action={null}>
    <dl className="shortcutList">{[["1 / 2 / 3","Choose forecast mode"],["← / →","Step through forecast history"],
      ["R","Swap travel direction"],["V","Switch vehicle profile"],["L","Toggle Latest only"],["?","Show shortcuts"]].map(([key,action])=>
      <div key={key}><dt><kbd>{key}</kbd></dt><dd>{action}</dd></div>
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
      <p role="status">{state}</p>
    </form>
  </Modal>;
}
