import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowRight, ArrowRightLeft, ChevronDown, Clock3, History, Info, ShieldCheck, TriangleAlert, CalendarClock, ChartSpline, AudioLines, Cloud } from "lucide-react";
import "@fontsource-variable/manrope";
import "@fontsource/ibm-plex-mono/latin-500.css";
import { windows, worstCheckpointIndex, revisionPath, names } from "@passshift/shared/driver";
import { displaySignalReason } from "@passshift/shared";
import { evaluateCorridorForVehicle, formatFreshness, formatRunIST } from "@passshift/shared/traveler";
import { History as ForecastHistory } from "./ForecastHistory";
import { Horizon, ShortcutHelp, Watch, WindowPicker } from "./CrossingControls";
import { retrospective, historyPoint } from "./history";
import type { WindowDecision } from "./api";
import { Rules } from "./Rules";
import { Range } from "./Range";
import { Matrix } from "./Matrix";
import { Proof } from "./Proof";
import { Planner } from "./Planner";
import { AudioPanel, Controls, Driver, useBrief } from "./Driver";
import { useCorridor, type Corridor } from "./useCorridor";
import { journey, surge, type Direction, type Journey } from "./journey";
import "./style.css";
import "./landscape.css";
import "./suite.css";
import "./planner.css";

const modes = [["LIVE","Live"],["REPLAY","Dec 10 Flip"],["WHIPSAW","Dec 7–9 Whipsaw"]] as const;
const tabs = [
  ["Overview",ChartSpline],["Windows",CalendarClock],["Driver Brief",AudioLines],["AWS Proof",Cloud]
] as const;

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
  const {head,outcome} = model;
  const held=outcome==="REJECTED_OUT_OF_ORDER";
  const label=held ? "Fence held" : head?.isStale ? "Stale" :
    outcome==="PUBLISHED" ? "Published" : outcome==="RUNNING" ? "Running" : outcome==="BACKFILLED" ? "Restored" : "Check";
  return <small className={"outcome "+outcome} title={label+" · "+(head?.executionArn.split(":").at(-1) ?? outcome)}>
    {held ? <ShieldCheck size={14}/> : <i/>}<span>{label}</span>
  </small>;
}

function App() {
  const model = useCorridor();
  const [scrolled,setScrolled] = useState(false);
  useEffect(()=>{
    const track = () => setScrolled(window.scrollY > 12);
    track();
    window.addEventListener("scroll",track,{passive:true});
    return ()=>window.removeEventListener("scroll",track);
  },[]);
  const { head, mode, busy, error, select, slot, setSlot, vehicle, setVehicle } = model;
  const [rules,setRules] = useState(false);
  const [shortcuts,setShortcuts] = useState(false);
  const [watch,setWatch] = useState(false);
  const [sweep,setSweep] = useState(0);
  const [direction,setDirection] = useState<Direction>("MANALI_TO_SISSU");
  const [back,setBack] = useState(3);
  const trip = journey(direction);
  const [stop,setStop]=useState<number>();
  const last=(head?.comparisonRuns.length ?? 1)-1;
  const preview=head && !busy && !head.isStale && !model.elapsed && stop!==undefined ?
    retrospective(head,stop,vehicle,head.runEvaluations) : undefined;
  const shown=preview?.decision ?? head;
  const adjusted=preview?.adjusted ?? model.adjusted;
  const brief = useBrief(model,trip,!!preview);
  useEffect(()=>setStop(undefined),[mode,slot,vehicle,direction,head?.runTimeUtc,head?.windowDate,model.session]);
  const [tab,setTab] = useState(0);
  const [peek, setPeek] = useState(false);
  const [hover, setHover] = useState<number>();
  const [drawer, setDrawer] = useState<number>();
  const [comparison,setComparison] = useState<{from:number;value:string}>();
  const {playingRuns} = model;
  const canPeek = (head?.comparisonRuns.length ?? 0) > 1;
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
  useEffect(()=>{
    if (!comparison) return;
    const timer = setTimeout(()=>setComparison(undefined),4800);
    return ()=>clearTimeout(timer);
  },[comparison]);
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
    setDirection(trip.reversed ? "MANALI_TO_SISSU" : "SISSU_TO_MANALI");
    setSweep(count=>count+1);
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
    <header data-scrolled={scrolled}><div className="wrap flex items-center justify-between">
      <div className="brand flex items-center gap-2"><img src="/pass.svg" width="40" height="34" alt=""/>PassShift</div>
      <div className="switch" data-mode={mode} role="group" aria-label="Forecast mode">
        {modes.map(([key,label])=><button key={key} disabled={!!busy} aria-pressed={mode===key}
          onClick={()=>{setComparison(undefined);select(key);}}>{key==="LIVE"? <i className="liveDot" aria-hidden="true"/>: <History size={14}/>}{label}</button>)}
      </div>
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
      {mode==="LIVE" && <Horizon model={model}/>}
      {error && <div role="alert" className="error flex items-center gap-3"><TriangleAlert size={18}/>{error}
        <button disabled={!!busy} onClick={() => select(mode)}>Retry</button></div>}
      <section id="crossing" tabIndex={-1} data-slot={slot} className={"hero panel " + signal} aria-live="polite">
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
            </div>
          : alternative && !busy ? <button className="alternative" onClick={()=>recommend(alternative.slot)}>
            {windows[alternative.slot]!.name} {windows[alternative.slot]!.time} is
            <b className={alternative.signal}>{alternative.signal}</b><ArrowRight size={16}/>
          </button> : <div className="slotLabel"><Clock3 size={15}/>{windows[slot]!.name} · {windows[slot]!.time} IST</div>}
          </div>
          <div className="heroActions">
            <Controls brief={brief}/>
            <button disabled={!head || !!preview} onClick={()=>setRules(true)} aria-haspopup="dialog"><Info size={16}/>Rules</button>
            {head && !preview && !head.isStale && !model.elapsed && (mode==="LIVE" || (mode==="REPLAY" && model.session)) &&
              <button onClick={()=>setWatch(true)} aria-haspopup="dialog">Watch window</button>}
          </div>
        </div>
        </div>
        <div className="historySlot">{head && <ForecastHistory forecast={head} index={preview ? stop! : last} choose={showStop}
          disabled={!!busy || head.isStale || model.elapsed}/>}</div>
      </section>
      <AudioPanel brief={brief} inDriver={tab===2}/>
      {rules && <Rules model={model} close={()=>setRules(false)}/>}
      {shortcuts && <ShortcutHelp close={()=>setShortcuts(false)}/>}
      {watch && <Watch model={model} close={()=>setWatch(false)}/>}
      <nav className="tabs" aria-label="Crossing tools">
        {tabs.map(([label,Icon],i)=><button key={label} aria-pressed={tab===i} onClick={event=>{
          setStop(undefined);
          setTab(i);
          setComparison(undefined);
          setHover(undefined);
          setDrawer(undefined);
          event.currentTarget.scrollIntoView({block:"nearest",inline:"nearest"});
        }}>
          <Icon className="tabIcon" size={17} aria-hidden="true"/>{label}{i===3 && <Publication model={model}/>}
        </button>)}
      </nav>
      {preview && <p className="latestContext">Latest published forecast below · Preview applies to the hero only</p>}
      {tab===0 && <Matrix order={trip.order} model={{...model,setSlot:choose}} peek={peek && canPeek} setPeek={setPeek} hover={setHover} index={drawer}
        inspect={setDrawer}/>}
      {tab===1 && <Planner trip={trip} back={back} setBack={setBack} model={{...model,setSlot:choose}}/>}
      {tab===2 && head && <Driver head={head} brief={brief}/>}
      {tab===3 && <Proof model={model} cache={brief.cache}/>}
      <footer>
        <div><a href="https://hplahaulspiti.nic.in/road-status/" target="_blank" rel="noopener noreferrer">District road status ↗</a>
          <span>·</span><a href="https://hplahaulspiti.nic.in/lahaul-spiti-police/" target="_blank" rel="noopener noreferrer">Himachal Police ↗</a></div>
        <div>ECMWF IFS HRES · <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Data via Open-Meteo ↗</a></div>
      </footer>
    </main>}
  </>;
}

createRoot(document.getElementById("root")!).render(<App/>);

