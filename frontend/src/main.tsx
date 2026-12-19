import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type SetStateAction } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeft, ArrowRight, ArrowRightLeft, Check, ChevronDown, Clock3, History, Info, ShieldCheck, TriangleAlert, CalendarClock, ChartSpline, AudioLines, Cloud, UserRound } from "lucide-react";
import "@fontsource-variable/manrope";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/noto-sans-devanagari";
import "@fontsource/ibm-plex-mono/latin-500.css";
import { windows, worstCheckpointIndex, revisionPath, names, canPlan } from "@passshift/shared/driver";
import { displaySignalReason, REPLAY_DATE, type Mode, type VehicleProfile } from "@passshift/shared";
import { evaluateCorridorForVehicle, formatFreshness, formatRunIST } from "@passshift/shared/traveler";
import { History as ForecastHistory } from "./ForecastHistory";
import { Horizon, ShortcutHelp, Watch, WindowPicker } from "./CrossingControls";
import { retrospective, historyPoint } from "./history";
import type { WindowDecision } from "./api";
import { Rules } from "./Rules";
import { Range } from "./Range";
import { Matrix } from "./Matrix";
import { Proof, ProofReceipt } from "./Proof";
import { receiptState } from "./receipt";
import { Planner } from "./Planner";
import { AudioPanel, Controls, Driver, useBrief } from "./Driver";
import { useCorridor, type Corridor } from "./useCorridor";
import { journey, surge, type Direction, type Journey } from "./journey";
import { useProfile } from "./useProfile";
import { initialTrip } from "./useTripSession";
import { tripParams, type TripContext, type TripSelection } from "./tripContext";
import { AccountPanel } from "./AccountPanel";
import { TripTools } from "./TripTools";
import "./style.css";
import "./landscape.css";
import "./suite.css";
import "./planner.css";
import "./winter-theme.css";
import "./passboard.css";

const snowflakes = [
  {x:"4%",s:"4px",d:"21s",delay:"-3s",o:".5",drift:"22px"},
  {x:"11%",s:"2px",d:"16s",delay:"-11s",o:".62",drift:"-16px"},
  {x:"19%",s:"5px",d:"25s",delay:"-17s",o:".4",drift:"30px"},
  {x:"27%",s:"3px",d:"18s",delay:"-7s",o:".55",drift:"-22px"},
  {x:"35%",s:"2px",d:"14s",delay:"-12s",o:".5",drift:"14px"},
  {x:"43%",s:"4px",d:"22s",delay:"-2s",o:".45",drift:"-26px"},
  {x:"51%",s:"3px",d:"17s",delay:"-14s",o:".6",drift:"18px"},
  {x:"59%",s:"5px",d:"26s",delay:"-8s",o:".38",drift:"-30px"},
  {x:"67%",s:"2px",d:"15s",delay:"-5s",o:".55",drift:"20px"},
  {x:"74%",s:"4px",d:"23s",delay:"-19s",o:".42",drift:"-14px"},
  {x:"81%",s:"3px",d:"18s",delay:"-9s",o:".55",drift:"24px"},
  {x:"88%",s:"2px",d:"14s",delay:"-4s",o:".6",drift:"-18px"},
  {x:"94%",s:"4px",d:"24s",delay:"-15s",o:".42",drift:"16px"},
  {x:"98%",s:"3px",d:"19s",delay:"-6s",o:".5",drift:"-22px"},
] as const;

function Snowfield() {
  return <div className="snowfield" aria-hidden="true">
    {snowflakes.map((flake,i)=><i key={i} style={{
      "--x":flake.x,"--s":flake.s,"--d":flake.d,"--delay":flake.delay,"--o":flake.o,"--drift":flake.drift
    } as CSSProperties}/>)}
  </div>;
}

const modes = [["LIVE","Live"],["REPLAY","Dec 10 replay"],["WHIPSAW","Dec 7-9 replay"]] as const;
const tabs = [
  ["Overview",ChartSpline],["Windows",CalendarClock],["Driver Brief",AudioLines]
] as const;

function ScenarioMenu({mode,busy,choose}:{mode:Mode;busy?:string;choose:(mode:Mode)=>void}) {
  const [open,setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if (!open) return;
    const onPointer = (event:PointerEvent) => { if (root.current && !root.current.contains(event.target as Node)) setOpen(false); };
    const onKey = (event:KeyboardEvent) => {
      if (event.key==="Escape") { event.preventDefault(); setOpen(false); trigger.current?.focus(); }
    };
    document.addEventListener("pointerdown",onPointer);
    document.addEventListener("keydown",onKey);
    return ()=>{ document.removeEventListener("pointerdown",onPointer); document.removeEventListener("keydown",onKey); };
  },[open]);
  useEffect(()=>{
    if (open) menu.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"]')?.focus();
  },[open]);
  function pick(next:Mode) {
    setOpen(false);
    trigger.current?.focus();
    if (next!==mode) choose(next);
  }
  function move(event:ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key!=="ArrowDown" && event.key!=="ArrowUp") return;
    event.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])];
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(event.key==="ArrowDown" ? index+1 : index-1+items.length)%items.length]?.focus();
  }
  return <div className="scenarioMenu" ref={root}>
    <button ref={trigger} type="button" className="scenarioTrigger" aria-haspopup="menu" aria-expanded={open} aria-controls="scenario-options" disabled={!!busy} onClick={()=>setOpen(!open)}>
      <History size={14} aria-hidden="true"/>Scenarios<ChevronDown size={14} aria-hidden="true"/>
    </button>
    {open && <div ref={menu} id="scenario-options" className="scenarioOptions" role="menu" aria-label="Scenarios" onKeyDown={move}>
      {modes.map(([key,label])=><button key={key} type="button" role="menuitemradio" aria-checked={mode===key} className="scenarioOption" onClick={()=>pick(key)}>
        <span className="scenarioOptionMain">{key==="LIVE" ? "Live forecast" : label}{mode===key && <Check size={15} aria-hidden="true"/>}</span>
        <small>{key==="LIVE" ? "Current published forecast" : "Historical replay · recorded data"}</small>
      </button>)}
    </div>}
  </div>;
}

function ForecastContext({model}:{model:Corridor}) {
  const {head,mode,now} = model;
  const live = mode==="LIVE";
  const today = new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Kolkata"}).format(now);
  const date = head && new Date(head.windowDate+"T00:00Z").toLocaleDateString("en-US",{
    month:"short",day:"numeric",timeZone:"UTC"
  });
  const run = head && formatRunIST(head.runTimeUtc);
  return <div className="eyebrow">
    <span className={live ? "liveTag" : "replayTag"}>{live ? "Live" : mode==="WHIPSAW" ? "Replay" : "Historical replay"}
      {head && " · " + (live && head.windowDate===today ? "Today" : date)}{mode==="WHIPSAW" && head && " crossing"}</span>
    {run && head && <time className="runStamp" dateTime={head.runTimeUtc}
      title={"Model run " + run.date + " " + run.time + " IST · Crossing " + head.windowDate}>
      <span className={live ? undefined : "replayCode"}>{run.utc.slice(0,3)} run · </span>
      {live ? formatFreshness(head.publishedAtUtc,now,"Published") : run.date+" · "+run.time+" IST"}
    </time>}
  </div>;
}

function cause(model:Corridor, trip:Journey, head:WindowDecision|null, adjusted:boolean) {
  const {baseline,vehicle,elapsed,remaining,busy}=model;
  if (!head) return busy || "A verified forecast is unavailable.";
  if (model.head?.isStale) return "The last forecast was " + head.signal + ". Updates are delayed. Check local restrictions.";
  if (elapsed) return remaining ? "This window has started. Choose an upcoming crossing." :
    "No upcoming windows for this date. Review only.";
  const snow = head.metrics.maxPortalSnowfallCm.toFixed(2) + " cm";
  const low = head.metrics.minPortalTempC.toFixed(1) + "°C";
  if (adjusted) {
    if (head.reason==="COLD AIR")
      return "Portal low " + low + ". The 2WD rule flags air at or below freezing.";
    const conditions = head.reason==="COLD + SNOW" ? "Portal snow " + snow + ", low " + low : "Portal snow " + snow;
    return conditions + ". The forecast crosses the 2WD " + head.signal + " threshold.";
  }
  if (vehicle==="4X4" && baseline && evaluateCorridorForVehicle(baseline,"2WD").adjusted) {
    return "Portal snow " + snow + ", low " + low + ". 4×4 follows the base forecast. " +
      (head.metrics.minPortalTempC<=0 ? "Watch for freezing air." : "Check local access.");
  }
  const change = surge(head,trip);
  if (change) return change + " Both profiles are on hold.";
  if (head.reason==="VOLATILE FLIP") {
    const i = head.checkpoints.findIndex(p=>p.snowfallDeltaCm===head.metrics.maxSnowfallDeltaCm);
    const point = head.checkpoints[i];
    if (point && point.snowfallDeltaCm !== null && point.snowfallDeltaCm>0)
      return names[i]+" snow rose by "+point.snowfallDeltaCm.toFixed(2)+" cm to "+point.snowfallCm.toFixed(2)+" cm. Both profiles are on hold.";
  }
  if (head.signal==="HOLD") return "Portal snow " + snow + ", low " + low + ". Both profiles are on hold.";
  return head.verdictText.replace(" Check road restrictions before leaving."," Check local advisories.");
}

function Publication({model}:{model:Corridor}) {
  const {head,outcome,mode,execution,busy,error} = model;
  const state = receiptState({mode,head,execution,outcome,busy,error});
  const label = state.key==="LOADING" ? "Running" : state.key==="UNAVAILABLE" ? "Unavailable" : state.label;
  return <small className={"outcome "+state.key} title={label+" · "+(head?.executionArn.split(":").at(-1) ?? outcome)}>
    {state.key==="FENCE" ? <ShieldCheck size={14}/> : <i/>}<span>{label}</span>
  </small>;
}

function App() {
  const profile = useProfile();
  const [initial] = useState(()=>initialTrip(window.location.search,profile.guest.preferences,Date.now()));
  const model = useCorridor(initial.selection);
  const [scrolled,setScrolled] = useState(false);
  useEffect(()=>{
    const track = () => setScrolled(window.scrollY > 12);
    track();
    window.addEventListener("scroll",track,{passive:true});
    return ()=>window.removeEventListener("scroll",track);
  },[]);
  const { head, mode, busy, error, slot, vehicle } = model;
  const [account,setAccount] = useState(false);
  const [rules,setRules] = useState(false);
  const [shortcuts,setShortcuts] = useState(false);
  const [watch,setWatch] = useState(false);
  const [sweep,setSweep] = useState(0);
  const [direction,setDirection] = useState<Direction>(initial.selection.direction);
  const [returnLeg,setReturnLeg] = useState(()=>initial.selection.returnDate && initial.selection.returnSlot!==undefined ?
    {date:initial.selection.returnDate,slot:initial.selection.returnSlot} : undefined);
  const [restoreNotice,setRestoreNotice] = useState(initial.notice);
  const date = head?.windowDate ?? (mode==="LIVE" ? model.dates[model.day]! : REPLAY_DATE);
  const selection:TripSelection = {mode,date,slot,vehicle,direction,...(returnLeg ? {returnDate:returnLeg.date,returnSlot:returnLeg.slot} : {})};
  const dirty = useRef(false);
  const restoredOwner = useRef<string|undefined>(undefined);
  const hasAccount = useRef(false);
  const setVehicle = (next:SetStateAction<VehicleProfile>) => { dirty.current=true; model.setVehicle(next); };
  const setSlot = (next:number) => { dirty.current=true; model.setSlot(next); };
  function select(next:Mode) {
    if (next===mode) return;
    dirty.current=true;
    setReturnLeg(undefined);
    setRestoreNotice("");
    return model.select(next);
  }
  function setReturn(next:string|null, nextSlot?:number) {
    dirty.current=true;
    setReturnLeg(next && nextSlot!==undefined ? {date:next,slot:nextSlot} : undefined);
  }
  function applySelection(next:TripSelection,remember:boolean) {
    dirty.current=remember;
    setDirection(next.direction);
    model.setVehicle(next.vehicle);
    setReturnLeg(next.returnDate && next.returnSlot!==undefined ? {date:next.returnDate,slot:next.returnSlot} : undefined);
    setRestoreNotice("");
    void model.select(next.mode,next,true);
  }
  function resume(next:TripSelection) {
    applySelection(next,true);
    setAccount(false);
    setTab(1);
  }
  useEffect(()=>{
    if (profile.session) {
      hasAccount.current=true;
      if (profile.status!=="synced" || restoredOwner.current===profile.session.sub || model.initializing || busy) return;
      restoredOwner.current=profile.session.sub;
      if (dirty.current || new URLSearchParams(window.location.search).has("mode")) return;
      const next=profile.preferences.selection;
      if (next) applySelection({...next,vehicle:profile.preferences.vehicle ?? next.vehicle},false);
      else if (profile.preferences.vehicle) model.setVehicle(profile.preferences.vehicle);
      return;
    }
    if (hasAccount.current) {
      hasAccount.current=false;
      restoredOwner.current=undefined;
      dirty.current=false;
      setAccount(false);
      const guest=initialTrip("",profile.guest.preferences,Date.now()).selection;
      applySelection({...guest,slot:guest.slot ?? 0},false);
    }
  },[profile.session?.sub,profile.status,model.initializing,busy]);
  useEffect(()=>{
    if (!dirty.current || model.initializing || busy || profile.status==="loading" || profile.signedIn && profile.status==="error") return;
    dirty.current=false;
    profile.setPreferences({vehicle,selection});
    const url = new URL(window.location.href);
    if (tripParams.some(key=>url.searchParams.has(key))) {
      for (const key of [...tripParams,"v","assessment"]) url.searchParams.delete(key);
      window.history.replaceState(window.history.state,"",url);
    }
  },[mode,date,slot,vehicle,direction,returnLeg,busy,model.initializing,profile.status]);
  const trip = journey(direction);
  const [stop,setStop]=useState<number>();
  const last=(head?.comparisonRuns.length ?? 1)-1;
  const preview=head && !busy && !head.isStale && !model.elapsed && stop!==undefined ?
    retrospective(head,stop,vehicle,head.runEvaluations) : undefined;
  const shown=preview?.decision ?? head;
  const adjusted=preview?.adjusted ?? model.adjusted;
  useEffect(()=>setStop(undefined),[mode,slot,vehicle,direction,head?.runTimeUtc,head?.windowDate,model.session]);
  const [tab,setTab] = useState(0);
  const lastTravelerTab = useRef(0);
  useEffect(()=>{ if (tab<3) lastTravelerTab.current = tab; },[tab]);
  const [peek, setPeek] = useState(false);
  const [hover, setHover] = useState<number>();
  const [drawer, setDrawer] = useState<number>();
  const [comparison,setComparison] = useState<{from:number;value:string}>();
  const {playingRuns} = model;
  const canPeek = (head?.comparisonRuns.length ?? 0) > 1;
  const context:TripContext = {model:{...model,setSlot,setVehicle,selectDay:index=>{
    dirty.current=true;
    return model.selectDay(index);
  }},trip,selection,profile,preview:!!preview,resume,setReturn,
    openAccount:()=>setAccount(true),openWatch:()=>setWatch(true),openPlanner:()=>openTab(1),openEvidence:()=>openTab(3)};
  const brief = useBrief(model,trip,!!preview,context);
  const returnHead = returnLeg?.date===date ? model.published : model.horizon.find(candidate=>candidate?.windowDate===returnLeg?.date);
  const returnWindow = returnLeg && returnHead?.windows[returnLeg.slot];
  const returnNeedsReview = !!returnLeg && !busy && (!head || !returnWindow || !!returnHead?.isStale ||
    returnLeg.date<date || returnLeg.date===date && returnLeg.slot<=slot ||
    !canPlan(returnWindow,model.now,returnHead?.isStale) || evaluateCorridorForVehicle(returnWindow,vehicle).signal==="HOLD");
  useEffect(() => {
    setDrawer(undefined);
    setHover(undefined);
    setPeek(false);
  }, [mode, model.session]);

  useEffect(()=>{
    setComparison(undefined);
  },[mode,vehicle]);
  useEffect(()=>{
    setDrawer(undefined);
    setHover(undefined);
  },[slot]);
  function choose(next:number) {
    setComparison(undefined);
    setSlot(next);
  }
  function recommend(next:number) {
    if (!head) return;
    const other = head.windows[next]!;
    const changes = head.checkpoints.map((p,i)=>Math.abs(p.snowfallCm-other.checkpoints[i]!.snowfallCm));
    const i = changes.indexOf(Math.max(...changes));
    const from = head.checkpoints[i]!;
    const to = other.checkpoints[i]!;
    const delta = changes[i] ? names[i]+" snow · "+from.snowfallCm.toFixed(2)+" → "+to.snowfallCm.toFixed(2)+" cm" :
      head.metrics.minPortalTempC!==other.metrics.minPortalTempC ?
        "Portal low · "+head.metrics.minPortalTempC.toFixed(1)+" → "+other.metrics.minPortalTempC.toFixed(1)+"°C" :
        "Total revision · "+revisionPath(head).total.toFixed(2)+" → "+revisionPath(other).total.toFixed(2)+" cm";
    setComparison({from:slot,value:delta});
    setSlot(next);
  }
  const best = model.choices?.history;
  const candidate = best !== undefined && head && !head.isStale && !model.elapsed && best !== slot
    ? head.windows[best] : undefined;
  const alternative = candidate && head && (candidate.signal !== head.signal ||
    revisionPath(candidate).total !== revisionPath(head).total ||
    candidate.metrics.maxPortalSnowfallCm !== head.metrics.maxPortalSnowfallCm) ? candidate : undefined;
  const signal = head?.isStale || model.elapsed ? "STALE_LKG" : shown?.signal;
  const title = head?.isStale ? "STALE" : model.elapsed ? "REVIEW" : signal ?? (busy ? "Loading…" : "Unavailable");
  const reason = head?.isStale ? "LAST VERIFIED" : model.elapsed ? "WINDOW " + model.phase :
    shown ? (adjusted ? "2WD · " : "") + displaySignalReason(shown) : undefined;
  const selected = tab===0 ? drawer : undefined;
  const highlight = shown && !head?.isStale && !model.elapsed && (preview?.base ?? model.baseline)?.signal==="HOLD" ? worstCheckpointIndex(shown) : -1;
  function showStop(i:number) {
    setStop(i===last ? undefined : i);
    setDrawer(undefined);
    setComparison(undefined);
    setPeek(false);
    setTab(0);
  }
  function swapDirection() {
    dirty.current=true;
    setDirection(trip.reversed ? "MANALI_TO_SISSU" : "SISSU_TO_MANALI");
    setSweep(count=>count+1);
  }
  function openTab(next:number) {
    setStop(undefined);
    setTab(next);
    setHover(undefined);
    setDrawer(undefined);
  }
  useEffect(()=>{
    function shortcut(event:KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented || event.repeat ||
        document.querySelector("dialog[open]") ||
        (event.target instanceof Element && event.target.closest("input,select,textarea,[contenteditable],[role=listbox]"))) return;
      const key = event.key.toLowerCase();
      if (key==="?" ) setShortcuts(true);
      else if (!busy && /^[1-3]$/.test(key)) void select(modes[Number(key)-1]![0]);
      else if (key==="r") swapDirection();
      else if (key==="v" && !playingRuns) setVehicle(vehicle==="2WD" ? "4X4" : "2WD");
      else if (key==="l" && canPeek) { setPeek(!peek); setTab(0); }
      else if ((key==="arrowleft" || key==="arrowright") && head && !head.isStale && !model.elapsed && !busy) {
        const index = preview ? stop! : last;
        const next = Math.max(0,Math.min(last,index+(key==="arrowleft" ? -1 : 1)));
        if (next!==index) showStop(next);
      } else return;
      event.preventDefault();
    }
    window.addEventListener("keydown",shortcut);
    return ()=>window.removeEventListener("keydown",shortcut);
  });
  return <>
    <Snowfield/>
    <header data-scrolled={scrolled}><div className="wrap headerGrid">
      <div className="brand flex items-center gap-2"><img src="/pass.svg" width="40" height="34" alt=""/>PassShift</div>
      <div className="switch" data-mode={mode} role="group" aria-label="Forecast mode">
        <button type="button" className="modeLive" disabled={!!busy} aria-pressed={mode==="LIVE"}
          onClick={()=>{setComparison(undefined);select("LIVE");}}><i className="liveDot" aria-hidden="true"/>Live</button>
        <ScenarioMenu mode={mode} busy={busy} choose={next=>{setComparison(undefined);select(next);}}/>
        {mode!=="LIVE" && <span className="replayChip" role="status">
          <History size={13} aria-hidden="true"/><span>Replay · {mode==="WHIPSAW" ? "Dec 7–9" : "Dec 10"}</span>
          <button type="button" disabled={!!busy} onClick={()=>{setComparison(undefined);select("LIVE");}}>Back to live</button>
        </span>}
      </div>
      <button className="accountEntry" type="button" aria-haspopup="dialog" onClick={()=>setAccount(true)}>
        <UserRound size={17} aria-hidden="true"/>{profile.signedIn ? "My account" : profile.configured ? "Sign in" : "Saved trips"}</button>
    </div></header>
    {model.initializing ? <main className="wrap" key="loading"><p className="panel placeholder" role="status">Loading forecast…</p></main> :
    <main className="wrap" key="forecast">
      <div className="route">
        <h1><span>{trip.origin}<small>{trip.reversed ? "3,120" : "2,050"} m</small></span>
          <button className="swap" aria-label="Swap travel direction" aria-pressed={trip.reversed}
            onClick={swapDirection}>
            <ArrowRightLeft aria-hidden="true"/>
          </button><span>{trip.destination}<small>{trip.reversed ? "2,050" : "3,120"} m</small></span>
        </h1>
        <div className="tripControls">
          <WindowPicker model={model} choose={choose}/>
          <label className="picker vehiclePicker">
            <select disabled={playingRuns} aria-label="Vehicle profile" value={vehicle} onChange={e=>setVehicle(e.target.value==="2WD"?"2WD":"4X4")}>
              <option value="2WD">2WD</option><option value="4X4">4×4</option>
            </select><ChevronDown size={14}/>
          </label>
          <div className="vehicleSwitch" role="group" aria-label="Vehicle profile">
            <button disabled={playingRuns} aria-pressed={vehicle==="2WD"} onClick={()=>setVehicle("2WD")}>2WD / Sedan</button>
            <button disabled={playingRuns} aria-pressed={vehicle==="4X4"} onClick={()=>setVehicle("4X4")}>4×4</button>
          </div>
        </div>
      </div>
      {mode==="LIVE" && <Horizon model={context.model}/>}
      {restoreNotice && <div role="status" className="error flex items-center gap-3"><TriangleAlert size={18}/>{restoreNotice}
        <button onClick={()=>setRestoreNotice("")}>Dismiss</button></div>}
      {model.notice.startsWith("Saved date") && <div role="status" className="error flex items-center gap-3"><TriangleAlert size={18}/>{model.notice}</div>}
      {returnNeedsReview && tab!==1 && <div role="status" className="error flex items-center gap-3"><TriangleAlert size={18}/>
        Your selected return needs review.<button onClick={()=>openTab(1)}>Review return</button></div>}
      {error && <div role="alert" className="error flex items-center gap-3"><TriangleAlert size={18}/>{error}
        <button disabled={!!busy} onClick={model.retry}>Retry</button></div>}
      <section id="crossing" tabIndex={-1} data-slot={slot} data-verdict={signal ?? "LOADING"} className={"hero panel " + signal} aria-live="polite">
        <div className="heroScene">
        <Range start={trip.start} sweep={sweep} head={shown} highlight={highlight} active={tab===0 ? selected ?? hover : undefined}
          selected={selected} latestOnly={peek} quiet={signal==="STALE_LKG"}
          open={index=>{
            setTab(0);
            setHover(undefined);
            setComparison(undefined);
            setDrawer(selected===index ? undefined : index);
          }}/>
        <div className="story">
          {preview ? <div className="previewHead"><b>History preview · Retrospective check{!preview.archived && " · Browser recalculation"}</b>
            <button onClick={()=>showStop(last)}>Back to latest</button></div> : <ForecastContext model={model}/>}
          <div className="historyReading" key={shown?.runTimeUtc}>
          <div className="signal" key={vehicle}><strong>{title}</strong>{reason && <span>{reason}</span>}</div>
          <p>{playingRuns && !head ? "Preparing the first forecast for this crossing…" : preview && head ? names[historyPoint(head)]+" · "+shown!.checkpoints[historyPoint(head)]!.snowfallCm.toFixed(2)+" cm snow. Portal low "+shown!.metrics.minPortalTempC.toFixed(1)+"°C." : cause(model,trip,shown,adjusted)}</p>
          </div>
          <div className="sceneAction">
          {preview ? <button className="returnLatest" onClick={()=>showStop(last)}>Switch to latest to play/copy</button>
          : comparison && !busy && !error && signal!=="STALE_LKG" ?
            <div className="sceneNote comparisonNote" role="status">
              <b>{comparison.value}</b><small>{windows[comparison.from]!.name} → {windows[slot]!.name} · Forecast</small>
              <button type="button" onClick={()=>setComparison(undefined)}>Dismiss</button>
            </div>
          : alternative && !busy ? <button className="alternative" onClick={()=>recommend(alternative.slot)}>
            <span className="alternativeCopy">
              <small>{alternative.signal==="GO" ? "Best window" : "Alternative window"}</small>
              <span>{windows[alternative.slot]!.name} {windows[alternative.slot]!.time} is <b className={alternative.signal}>{alternative.signal}</b></span>
            </span>
            <span className="alternativeArrow" aria-hidden="true"><ArrowRight size={18}/></span>
          </button> : head ? <div className="slotLabel"><Clock3 size={15}/>{windows[slot]!.name} · {windows[slot]!.time} IST</div> : null}
          </div>
          <div className="heroActions">
            <Controls brief={brief}/>
            <div className="heroSecondary">
              <button className="heroSecondaryButton" type="button" onClick={()=>openTab(1)}><CalendarClock size={16}/>Plan return</button>
              <details className="heroMore">
                <summary><ChevronDown size={15} aria-hidden="true"/>More</summary>
                <div className="heroMoreMenu">
                  <button disabled={!head || !!preview} onClick={()=>setRules(true)} aria-haspopup="dialog"><Info size={16}/>Rules</button>
                  {head && !preview && !head.isStale && !model.elapsed && (mode==="LIVE" || (mode==="REPLAY" && model.session)) &&
                    <button onClick={()=>setWatch(true)} aria-haspopup="dialog">Watch window</button>}
                </div>
              </details>
            </div>
          </div>
        </div>
        </div>
        <div className="historySlot">{head && <ForecastHistory forecast={head} index={preview ? stop! : last} choose={showStop}
          disabled={!!busy || head.isStale || model.elapsed}/>}</div>
      </section>
      <ProofReceipt model={model} openProof={()=>openTab(3)}/>
      <TripTools context={context}/>
      <AudioPanel brief={brief} inDriver={tab===2}/>
      {rules && <Rules model={model} close={()=>setRules(false)}/>}
      {shortcuts && <ShortcutHelp close={()=>setShortcuts(false)}/>}
      {watch && <Watch model={model} close={()=>setWatch(false)}/>}
      <nav className="tabs" aria-label="Crossing tools">
        {tabs.map(([label,Icon],i)=><button key={label} aria-pressed={tab===i} onClick={event=>{
          openTab(i);
          event.currentTarget.scrollIntoView({block:"nearest",inline:"nearest"});
        }}>
          <Icon className="tabIcon" size={17} aria-hidden="true"/>{label}
        </button>)}
        <button type="button" className="expeditionLogTrigger" aria-pressed={tab===3} onClick={event=>{
          openTab(3);
          event.currentTarget.scrollIntoView({block:"nearest",inline:"nearest"});
        }}>
          <Cloud className="tabIcon" size={16} aria-hidden="true"/>Expedition Log<Publication model={model}/>
        </button>
      </nav>
      {preview && <p className="latestContext">Latest published forecast below · Preview applies to the hero only</p>}
      {tab===0 && <Matrix order={trip.order} model={{...context.model,setSlot:choose}} peek={peek && canPeek} setPeek={setPeek} hover={setHover} index={drawer}
        inspect={setDrawer}/>}
      {tab===1 && <Planner trip={trip} back={returnLeg?.slot ?? 3} setBack={next=>setReturn(date,next)} model={{...context.model,setSlot:choose}} context={context}/>}
      {tab===2 && head && <Driver head={head} brief={brief}/>}
      {tab===3 && <div className="expeditionLog">
        <div className="expeditionBar">
          <button type="button" className="backToTools" onClick={()=>openTab(lastTravelerTab.current)}><ArrowLeft size={16} aria-hidden="true"/>Back to crossing tools</button>
          <span>Proof trail · Step Functions &amp; S3</span>
        </div>
        <Proof model={model} cache={brief.cache}/>
      </div>}
      <footer>
        <div><a href="https://hplahaulspiti.nic.in/road-status/" target="_blank" rel="noopener noreferrer">District road status ↗</a>
          <span>·</span><a href="https://hplahaulspiti.nic.in/lahaul-spiti-police/" target="_blank" rel="noopener noreferrer">Himachal Police ↗</a>
          <span>·</span><button type="button" onClick={()=>setShortcuts(true)}>Keyboard shortcuts</button></div>
        <div>ECMWF IFS HRES · <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Data via Open-Meteo ↗</a></div>
      </footer>
    </main>}
    {account && <AccountPanel context={context} close={()=>setAccount(false)}/>}
  </>;
}

createRoot(document.getElementById("root")!).render(<App/>);

