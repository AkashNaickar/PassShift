import { guestKey } from "./profileStore";
import "./zodConfig";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type SetStateAction } from "react";
import { createRoot } from "react-dom/client";
import { Compass, Radio, Sun, Wind, CloudSun, ArrowRight, ArrowRightLeft, Bookmark, Check, ChevronDown, History, Info, ShieldCheck, TriangleAlert, CalendarClock, ChartSpline, AudioLines, Play, Pause, Share2, Route, MapPin, Snowflake, Bluetooth, Server, type LucideIcon } from "lucide-react";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/noto-sans-devanagari";
import { windows, worstCheckpointIndex, revisionPath, names, canPlan } from "@passshift/shared/driver";
import { displaySignalReason, REPLAY_DATE, type Mode, type VehicleProfile } from "@passshift/shared";
import { SCENARIOS, VEHICLE_PROFILE_IDS, VEHICLE_PROFILES, copilotForecastFromHead, getScenario, getScenarioSummary, vehicleProfileForLegacy, type CorridorCheckpointId, type ScenarioId, type VehicleClassId } from "@passshift/shared";
import { evaluateCorridorForVehicle, formatFreshness, formatRunIST } from "@passshift/shared/traveler";
import { ScenarioHero, ScenarioOverview, VehicleClassSelector, type ScenarioViewId } from "./ScenarioExperience";
import { TripSimulator } from "./TripSimulator";
import { CorridorMap } from "./CorridorMap";
import { SnowLens } from "./SnowLens";
import { CopilotDrawer, type CopilotForecastContext } from "./CopilotDrawer";
import { FieldSensor } from "./FieldSensor";
import { ArchitectureFinOps } from "./ArchitectureFinOps";
import { ProveIt } from "./ProveIt";
import { AlpineFooter } from "./AlpineFooter";
import { History as ForecastHistory } from "./ForecastHistory";
import { Horizon, ShortcutHelp, Watch, WindowPicker } from "./CrossingControls";
import { Bhalu } from "./Bhalu";
import { retrospective, historyPoint } from "./history";
import { dayLabel } from "./corridorPresentation";
import type { WindowDecision } from "./api";
import { departurePlan, weatherAdvice } from "./departure";
import { DepartureGuide } from "./DepartureGuide";
import { TownComparison } from "./TownComparison";
import { Rules } from "./Rules";
import { ThresholdGauge, CrossingMetrics } from "./InstrumentViews";
import { Range } from "./Range";
import { RoadDecision, RoadStatus } from "./RoadStatus";
import { touristAccess } from "./roadAdvisory";
import { Matrix } from "./Matrix";
import { receiptState } from "./receipt";
import { Planner } from "./Planner";
import { AudioPanel, Driver, useBrief } from "./Driver";
import { useCorridor, type Corridor } from "./useCorridor";
import { journey, type Direction } from "./journey";
import { useProfile } from "./useProfile";
import { initialTrip } from "./useTripSession";
import { tripParams, type TripContext, type TripSelection } from "./tripContext";
import { AccountPanel } from "./AccountPanel";
import { AuditProofDrawer, RoadAccessDialog, ShareBriefDialog } from "./Overlays";
import { tripId } from "./profileStore";
import { legSnapshot, tripLink } from "./tripToolsHelpers";
import "./style.css";
import "./landscape.css";
import "./suite.css";
import "./planner.css";
import "./winter-theme.css";
import "./passboard.css";
import "./instruments.css";
import "./declutter.css";
import "./hundredx.css";
import "./unified.css";
import "./styles/tokens.css";
import "./human-craft.css";
import "./obsidian.css";
import "./winter-tones.css";
import "./profile-sheet.css";
import "./passport.css";
import "./dispatch.css";
import "./route-heading.css";
import "./garage.css";
import "./checkpoint-forecast.css";
import "./crossing-decision.css";
import "./alpine-footer.css";
import "./summit-welcome.css";
import { Avatar, EntryGate, PortalMark } from "./Entry";
import { entryTrip } from "./entryTrip";
import { rememberClass, savedClass, type Traveler } from "./deviceProfile";

const modes = [["LIVE","Live"],["REPLAY","Dec 10 · Flip"],["WHIPSAW","Dec 7–9 · Whipsaw"]] as const;
const scenarioIcons: Record<ScenarioId, LucideIcon> = {
  BLUEBIRD_CLEAR: Sun, FORECAST_WHIPSAW: Wind, ATAL_TUNNEL_BLIZZARD: Snowflake,
  BLACK_ICE_MORNING: TriangleAlert, NORTH_SOUTH_SPLIT: CloudSun
};
// Set the default to "classic" to roll back just the header route.
const routeStyle = new URLSearchParams(location.search).get("routeStyle") ?? "alpine";
const NAV_TABS = [
  ["Overview",ChartSpline],["Trip & Map",Route],["Snow Lens",Snowflake],["Field Sensor",Bluetooth],["System & Proof",Server]
] as const;
type TripTool = "trip" | "map" | "brief";

function ModeSwitcher({view,mode,busy,choose,chooseView}:{
  view:ScenarioViewId; mode:Mode; busy?:string;
  choose:(mode:Mode)=>void; chooseView:(next:"LIVE"|ScenarioId)=>void;
}) {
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
    choose(next);
  }
  function pickView(next:"LIVE"|ScenarioId) {
    setOpen(false);
    trigger.current?.focus();
    chooseView(next);
  }
  function move(event:ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key!=="ArrowDown" && event.key!=="ArrowUp") return;
    event.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])];
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(event.key==="ArrowDown" ? index+1 : index-1+items.length)%items.length]?.focus();
  }
  const scenario = view !== "LIVE" && view !== "LEGACY_PROOF" ? SCENARIOS.find(item=>item.id===view) : undefined;
  const live = !scenario && mode === "LIVE";
  const active = scenario ? "Simulation" : mode === "WHIPSAW" ? "Whipsaw" : "Dec 10 Flip";
  return <div className="forecastCompass" ref={root} onBlur={event=>{
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <div className="sourcePair" role="group" aria-label="Forecast source">
      <button type="button" aria-pressed={live} disabled={!!busy} onClick={()=>{
        setOpen(false);
        if (!live) chooseView("LIVE");
      }}><Radio size={17} aria-hidden="true"/>Live</button>
      <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={open} data-selected={!live}
        aria-controls={open ? "scenario-options" : undefined} disabled={!!busy} onClick={()=>setOpen(!open)}
        onKeyDown={event=>{ if(event.key==="ArrowDown") {event.preventDefault(); setOpen(true);} }}>
        <Compass size={17} aria-hidden="true"/>{live ? "Explore" : active}
      </button>
    </div>
    {open && <div ref={menu} id="scenario-options" className="forecastAtlas" role="menu" aria-label="Explore forecasts" onKeyDown={move}>
      <div role="group" aria-labelledby="modeGroupRecorded">
        <h3 id="modeGroupRecorded">Recorded forecasts</h3>
        <div className="replayPair">
          {modes.slice(1).map(([key,label])=>{
            const flip = key==="REPLAY";
            return <button key={key} type="button" role="menuitemradio" aria-checked={!scenario && mode===key} onClick={()=>pick(key)}>
              <svg viewBox="0 0 160 48" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
                <rect width="160" height="48" fill={flip ? "#ffdbac" : "#c1dded"}/>
                <circle cx={flip ? 109 : 42} cy="19" r="11" fill="#fff8dd"/>
                <path fill={flip ? "#b48685" : "#6d96b8"} d="M0 41 34 18 57 32 96 11 135 31 160 20V48H0Z"/>
                <path fill="#fff" d="m77 21 19-10 22 11-17-5-5 4-5-4Z"/>
                <path fill="#233d56" d={flip ? "M0 22 38 30 62 42 109 35 160 23V48H0Z" : "M0 31 39 41 72 34 121 21 160 35V48H0Z"}/>
                <path d={flip ? "M0 37H58Q78 37 84 19H160" : "M0 34 32 33 61 13 91 36 126 17 160 21"} stroke="#fff" strokeWidth="2" fill="none"/>
              </svg>
              <span>{label}</span>
              <small>{flip ? "One sharp change" : "Back and forth"}</small>
            </button>;
          })}
        </div>
      </div>
      <div role="group" aria-labelledby="modeGroupSimulated">
        <h3 id="modeGroupSimulated">Simulated scenarios</h3>
        {SCENARIOS.map(item=>{
          const checked = view === item.id;
          const Icon = scenarioIcons[item.id];
          return <button key={item.id} type="button" role="menuitemradio" aria-checked={checked} data-scenario={item.id} className="simulationChoice"
            title={`${item.label} — ${item.description}`} onClick={()=>pickView(item.id)}>
            <Icon size={17} aria-hidden="true"/><span>{item.label}</span>{checked && <Check size={15} aria-hidden="true"/>}
          </button>;
        })}
      </div>
    </div>}
  </div>;
}

function selectedDateLabel(date:string, dayIndex:number|undefined) {
  if (dayIndex !== undefined) {
    const day = dayLabel(date, dayIndex, "en");
    return day.calendar;
  }
  return new Date(date+"T00:00Z").toLocaleDateString("en-US",{
    month:"short",day:"numeric",timeZone:"UTC"
  });
}

function ForecastContext({model,date,dayIndex,localFixture,onRoadAccess}:{
  model:Corridor;date:string;dayIndex:number|undefined;localFixture?:boolean;onRoadAccess:()=>void;
}) {
  const {head,mode,now} = model;
  const live = mode==="LIVE";
  const dateLabel = selectedDateLabel(date,dayIndex);
  const run = head && formatRunIST(head.runTimeUtc);
  const source = live ? (localFixture ? "Preview" : "Live") : "Historical replay";
  return <div className="eyebrow">
    <span className={live ? "liveTag" : "replayTag"}>{source} · {dateLabel}</span>
    {run && head && <time className="runStamp" dateTime={head.runTimeUtc}
      title={"Model run " + run.date + " " + run.time + " IST · Crossing " + date}>
      {live
        ? <>{run.utc.slice(0,3)} run · {formatFreshness(head.publishedAtUtc,now,"Published")}</>
        : <span className="replayCode">{run.date} · {run.time} IST</span>}
    </time>}
    <button type="button" className="roadChip" onClick={onRoadAccess} aria-label="Road access: Unknown — open official road access">
      <ShieldCheck size={12} aria-hidden="true"/>Road access: <b>Unknown</b>
    </button>
  </div>;
}

function cause(model:Corridor, head:WindowDecision|null, adjusted:boolean) {
  const {elapsed,busy}=model;
  if (!head) return busy || "We can’t check the weather for this trip yet. Try again before leaving.";
  if (model.head?.isStale) return "The forecast is out of date. Check current conditions and road access before leaving.";
  if (elapsed) {
    const end=windows[model.slot]!.time.split("–")[1];
    if (model.phase==="STARTED") return "In progress until "+end+" IST. This forecast covers the full three hours.";
    if (model.phase==="ENDED") return "This window ended at "+end+" IST. Showing the earlier forecast.";
    return "Crossing time unavailable. Check the date and window.";
  }
  return weatherAdvice(head,adjusted);
}

function App({user,welcome}:{user:Traveler;welcome:()=>void}) {
  const profile = useProfile(user.key);
  const displayName = profile.session?.email?.split("@")[0] || (profile.signedIn ? "Traveler" : user.name);
  const classKey = profile.session ? "passshift.cloud."+profile.session.sub : user.key;
  const savedCount = profile.trips.filter(trip=>trip.status==="saved").length;
  const [initial] = useState(()=>entryTrip(user.key,profile.guest.preferences));
  const model = useCorridor({...initial.selection,autoDay:initial.autoDay});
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
  const [auditOpen,setAuditOpen] = useState(false);
  const [copilotOpen,setCopilotOpen] = useState(false);
  const [shareOpen,setShareOpen] = useState(false);
  const [roadOpen,setRoadOpen] = useState(false);
  const [sweep,setSweep] = useState(0);
  const [direction,setDirection] = useState<Direction>(initial.selection.direction);
  const [returnLeg,setReturnLeg] = useState(()=>initial.selection.returnDate && initial.selection.returnSlot!==undefined ?
    {date:initial.selection.returnDate,slot:initial.selection.returnSlot} : undefined);
  const [restoreNotice,setRestoreNotice] = useState(initial.notice);
  const [view,setView] = useState<ScenarioViewId>(() => initial.selection.mode && initial.selection.mode !== "LIVE" ? "LEGACY_PROOF" : "LIVE");
  const [vehicleClass,setVehicleClassState] = useState<VehicleClassId>(() => initial.preferred ?? vehicleProfileForLegacy(initial.selection.vehicle ?? "2WD"));
  const [scrubHour,setScrubHour] = useState(() => view !== "LIVE" && view !== "LEGACY_PROOF" ? getScenarioSummary(view).focusHourOffset : 0);
  const [selectedCheckpoint,setSelectedCheckpoint] = useState<CorridorCheckpointId>("south_portal");
  const scenarioId: ScenarioId | null = view !== "LIVE" && view !== "LEGACY_PROOF" ? view : null;
  const scenarioForecast = scenarioId ? getScenario(scenarioId) : null;
  const scenarioMode = !!scenarioForecast;
  const tripToolOptions: { id: TripTool; label: string; Icon: LucideIcon }[] = scenarioMode ? [
    { id: "trip", label: "Trip Simulator", Icon: Route },
    { id: "map", label: "Corridor Map", Icon: MapPin }
  ] : [
    { id: "trip", label: "Trip planner", Icon: CalendarClock },
    { id: "map", label: "Corridor Map", Icon: MapPin },
    { id: "brief", label: "Driver brief", Icon: AudioLines }
  ];
  const date = head?.windowDate ?? (mode==="LIVE" ? model.dates[model.day]! : REPLAY_DATE);
  const selection:TripSelection = {mode,date,slot,vehicle,direction,...(returnLeg ? {returnDate:returnLeg.date,returnSlot:returnLeg.slot} : {})};
  const dirty = useRef(false);
  const restoredOwner = useRef<string|undefined>(undefined);
  const hasAccount = useRef(false);
  useEffect(()=>{
    setVehicleClassState(prev => VEHICLE_PROFILES[prev].legacyProfile === vehicle ? prev : vehicleProfileForLegacy(vehicle));
  },[vehicle]);
  useEffect(()=>{
    if (view !== "LIVE" && view !== "LEGACY_PROOF") return;
    const next = mode === "LIVE" ? "LIVE" : "LEGACY_PROOF";
    if (view !== next) setView(next);
  },[mode,view]);
  const setVehicle = (next:SetStateAction<VehicleProfile>) => {
    dirty.current=true;
    model.setVehicle(next);
    const value = typeof next === "function" ? next(vehicle) : next;
    setVehicleClassState(prev => VEHICLE_PROFILES[prev].legacyProfile === value ? prev : vehicleProfileForLegacy(value));
  };
  function chooseVehicleClass(next:VehicleClassId) {
    dirty.current = true;
    setVehicleClassState(next);
    rememberClass(classKey,next);
    const legacy = VEHICLE_PROFILES[next].legacyProfile;
    if (legacy !== vehicle) model.setVehicle(legacy);
  }
  const setSlot = (next:number) => { dirty.current=true; model.setSlot(next); };
  function select(next:Mode) {
    setView(next === "LIVE" ? "LIVE" : "LEGACY_PROOF");
    if (next === "LIVE") setScrubHour(0);
    setComparison(undefined);
    setTab(0);
    setTripTool("trip");
    if (next===mode) return;
    dirty.current=true;
    setReturnLeg(undefined);
    setRestoreNotice("");
    return model.select(next);
  }
  function chooseView(next:"LIVE" | ScenarioId) {
    setComparison(undefined);
    setStop(undefined);
    setDrawer(undefined);
    setHover(undefined);
    setPeek(false);
    setTab(0);
    setTripTool("trip");
    if (next === "LIVE") { setView("LIVE"); setScrubHour(0); void select("LIVE"); return; }
    setView(next);
    setScrubHour(getScenarioSummary(next).focusHourOffset);
  }
  function openScenarioTab(index:number, tool?:TripTool) {
    setTab(index);
    if (tool) setTripTool(tool);
    document.querySelector(".navTrustBar")?.scrollIntoView({ block: "nearest" });
  }
  function changeDirection(next:Direction) {
    dirty.current = true;
    if (next !== direction) setSweep(count => count + 1);
    setDirection(next);
  }
  function setReturn(next:string|null, nextSlot?:number) {
    dirty.current=true;
    setReturnLeg(next && nextSlot!==undefined ? {date:next,slot:nextSlot} : undefined);
  }
  function applySelection(next:TripSelection,remember:boolean) {
    dirty.current=remember;
    setDirection(next.direction);
    model.setVehicle(next.vehicle);
    setVehicleClassState(prev => VEHICLE_PROFILES[prev].legacyProfile === next.vehicle ? prev : vehicleProfileForLegacy(next.vehicle));
    setReturnLeg(next.returnDate && next.returnSlot!==undefined ? {date:next.returnDate,slot:next.returnSlot} : undefined);
    setRestoreNotice("");
    setView(next.mode === "LIVE" ? "LIVE" : "LEGACY_PROOF");
    if (next.mode === "LIVE") setScrubHour(0);
    setComparison(undefined);
    setStop(undefined);
    setDrawer(undefined);
    setHover(undefined);
    setPeek(false);
    setTab(current => scenarioMode || current >= NAV_TABS.length ? 0 : current);
    setTripTool("trip");
    void model.select(next.mode,{...next,autoDay:!remember},true);
  }
  function resume(next:TripSelection) {
    applySelection(next,true);
    setAccount(false);
    setTab(1);
    setTripTool("trip");
  }
  useEffect(()=>{
    if (profile.session) {
      hasAccount.current=true;
      if (profile.status!=="synced" || restoredOwner.current===profile.session.sub || model.initializing || busy) return;
      restoredOwner.current=profile.session.sub;
      if (dirty.current || ["mode","window","vehicle"].some(k=>new URLSearchParams(window.location.search).has(k))) return;
      const next=profile.preferences.selection;
      if (next) {
        const selected=profile.preferences.vehicle ?? next.vehicle;
        applySelection({...next,vehicle:selected},false);
        const stored=savedClass(classKey);
        if (stored && VEHICLE_PROFILES[stored].legacyProfile===selected) setVehicleClassState(stored);
      }
      else if (profile.preferences.vehicle) {
        model.setVehicle(profile.preferences.vehicle);
        const stored=savedClass(classKey);
        setVehicleClassState(stored && VEHICLE_PROFILES[stored].legacyProfile===profile.preferences.vehicle ? stored : vehicleProfileForLegacy(profile.preferences.vehicle));
      }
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
    if (url.searchParams.has("window") || tripParams.some(key=>url.searchParams.has(key))) {
      for (const key of [...tripParams,"window","v","assessment"]) url.searchParams.delete(key);
      window.history.replaceState(window.history.state,"",url);
    }
  },[mode,date,slot,vehicle,vehicleClass,direction,returnLeg,busy,model.initializing,profile.status]);
  const trip = journey(direction);
  const [stop,setStop]=useState<number>();
  const last=(head?.comparisonRuns.length ?? 1)-1;
  const preview=head && !busy && !head.isStale && !model.elapsed && stop!==undefined ?
    retrospective(head,stop,vehicle,head.runEvaluations) : undefined;
  const shown=preview?.decision ?? head;
  const adjusted=preview?.adjusted ?? model.adjusted;
  useEffect(()=>setStop(undefined),[mode,slot,vehicle,direction,head?.runTimeUtc,head?.windowDate,model.session]);
  const [tab,setTab] = useState(()=>{
    const target=new URLSearchParams(location.search).get("tab")?.toLowerCase();
    return target==="proof" || target==="system" ? 4 : target==="trip" || target==="windows" ? 1 : 0;
  });
  const studyLink = useRef(new URLSearchParams(location.search).get("tab")?.toLowerCase()==="study");
  useEffect(()=>{
    if (!studyLink.current || model.initializing || tab!==0) return;
    const study = document.getElementById("forecast-study");
    if (study) {
      studyLink.current=false;
      study.scrollIntoView({block:"start"});
    }
  },[model.initializing,tab]);
  const proofLink = useRef(location.hash === "#prove-it" &&
    new URLSearchParams(location.search).get("tab")?.toLowerCase()==="proof");
  useEffect(()=>{
    if (!proofLink.current || model.initializing || tab!==4) return;
    const section = document.getElementById("prove-it");
    if (section) {
      proofLink.current=false;
      section.scrollIntoView({block:"start"});
    }
  },[model.initializing,tab]);
  const proofJump = useRef(false);
  useEffect(()=>{
    if (!proofJump.current || tab!==4) return;
    const section = document.getElementById("prove-it");
    if (section) {
      proofJump.current=false;
      section.scrollIntoView({behavior:"smooth",block:"start"});
    }
  },[tab]);
  const [tripTool,setTripTool] = useState<TripTool>("trip");
  useEffect(()=>{
    if (!scenarioMode && (tab === 2 || tab === 3)) setTab(0);
    if (scenarioMode && tripTool === "brief") setTripTool("trip");
  },[scenarioMode,tab,tripTool]);
  const [peek, setPeek] = useState(false);
  const [hover, setHover] = useState<number>();
  const [drawer, setDrawer] = useState<number>();
  const [comparison,setComparison] = useState<{from:number;to:number;value:string}>();
  const {playingRuns} = model;
  const canPeek = (head?.comparisonRuns.length ?? 0) > 1;
  const context:TripContext = {model:{...model,setSlot,setVehicle,selectDay:index=>{
    dirty.current=true;
    return model.selectDay(index);
  }},trip,selection,profile,preview:!!preview,resume,setReturn,
    openAccount:()=>setAccount(true),openWatch:()=>setWatch(true),openPlanner:()=>openTab(1),openEvidence:()=>setAuditOpen(true)};
  const heroDayIndex = mode === "LIVE" ? model.day : undefined;
  const heroDateLabel = selectedDateLabel(date, heroDayIndex);
  const brief = useBrief(model,trip,!!preview,context);
  const returnHead = returnLeg?.date===date ? model.published : model.horizon.find(candidate=>candidate?.windowDate===returnLeg?.date);
  const departure = model.published && !scenarioMode && !busy && !error && !preview && !playingRuns &&
    model.published.mode===mode && model.published.windowDate===date
    ? departurePlan(model.published,slot,vehicle,model.now,returnLeg ? {...returnLeg,day:returnHead ?? null} : undefined)
    : null;
  const returnNeedsReview = !!returnLeg && !busy && !preview && (!departure || !!departure.returnWarning);
  const watchSlot = head?.windows[slot];
  const liveWatchReady = !scenarioMode && mode === "LIVE" && head?.mode === "LIVE" && !head?.isStale &&
    !busy && !error && !preview && !playingRuns && !model.elapsed && selection.mode === "LIVE" &&
    head?.windowDate === selection.date && model.dates.includes(selection.date) &&
    !!watchSlot && canPlan(watchSlot, model.now);
  const returnEvaluatedHead = returnHead?.mode === mode ? { ...returnHead, windows: returnHead.windows.map(leg => ({
    ...leg, ...evaluateCorridorForVehicle(leg, vehicle)
  })) } : undefined;
  const outboundSnapshot = legSnapshot(head, selection.date, selection.slot);
  const inboundSnapshot = returnLeg ? legSnapshot(returnEvaluatedHead, returnLeg.date, returnLeg.slot) : undefined;
  const saved = profile.trips.some(item => item.id === tripId(selection));
  const saveDisabled = !head || !!busy || !!preview || playingRuns || profile.status === "loading" || saved;
  const receiptStateInfo = receiptState({mode,head,execution:model.execution,outcome:model.outcome,busy,error});
  const receiptPillLabel = receiptStateInfo.confirmed ? "Verified"
    : receiptStateInfo.local ? "Local preview"
    : receiptStateInfo.key === "STALE" ? "Stale"
    : receiptStateInfo.key === "FENCE" ? "Older update blocked"
    : "Unverified";
  const audioAvailable = !!brief.content?.audioSupported && !brief.audioDisabled && !preview;
  function saveCurrentTrip() {
    if (!head || saveDisabled || !outboundSnapshot) return;
    const assessment = {
      publishedAtUtc: head.publishedAtUtc, outbound: outboundSnapshot.signal,
      ...(inboundSnapshot && { inbound: inboundSnapshot.signal }),
      snowfallCm: outboundSnapshot.snow, lowC: outboundSnapshot.low
    };
    profile.saveTrip(selection, trip.outbound, assessment);
  }
  useEffect(() => {
    setDrawer(undefined);
    setHover(undefined);
    setPeek(false);
  }, [mode, model.session]);

  useEffect(()=>{
    setComparison(undefined);
  },[mode,vehicle,date,head?.runTimeUtc,direction]);
  useEffect(()=>{
    setDrawer(undefined);
    setHover(undefined);
    setComparison(previous=>previous?.to===slot ? previous : undefined);
  },[slot]);
  function choose(next:number) {
    setComparison(undefined);
    setSlot(next);
  }
  function recommend(next:number) {
    const now=Date.now();
    if (!head || !departure?.alternative || departure.alternative.slot!==next ||
        !canPlan(departure.current,now) || !canPlan(departure.alternative,now)) return;
    const other = head.windows[next]!;
    const changes = head.checkpoints.map((p,i)=>Math.abs(p.snowfallCm-other.checkpoints[i]!.snowfallCm));
    const i = changes.indexOf(Math.max(...changes));
    const from = head.checkpoints[i]!;
    const to = other.checkpoints[i]!;
    const delta = changes[i] ? names[i]+" snow · "+from.snowfallCm.toFixed(2)+" → "+to.snowfallCm.toFixed(2)+" cm" :
      head.metrics.minPortalTempC!==other.metrics.minPortalTempC ?
        "Portal low · "+head.metrics.minPortalTempC.toFixed(1)+" → "+other.metrics.minPortalTempC.toFixed(1)+"°C" :
        "Snow forecast changes · "+revisionPath(head).total.toFixed(2)+" → "+revisionPath(other).total.toFixed(2)+" cm";
    setComparison({from:slot,to:next,value:delta});
    setSlot(next);
  }
  const upcoming = !playingRuns && model.elapsed && head && !head.isStale && !busy && !error
    ? head.windows.find(w=>canPlan(w,model.now)) : undefined;
  const alternative = departure?.alternative;
  const signal = head?.isStale || model.elapsed ? "STALE_LKG" : shown?.signal;
  const roadRestricted = !scenarioMode && touristAccess(mode, date, vehicle) === "RESTRICTED";
  const conditionalGo = !scenarioMode && touristAccess(mode, date, vehicle) === "CONDITIONAL" && shown?.signal === "GO";
  const title = roadRestricted && shown ? "HOLD" : conditionalGo ? "CAUTION"
    : head?.isStale ? "STALE" : model.elapsed ? "REVIEW" : signal ?? (busy ? "Loading…" : "Unavailable");
  const reason = head?.isStale ? "LAST VERIFIED" : model.elapsed ? (model.phase==="STARTED" ? "IN PROGRESS" : "WINDOW " + model.phase) :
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
  function openTab(next:number, tool?:TripTool) {
    setStop(undefined);
    setTab(next);
    if (next === 1) setTripTool(tool ?? "trip");
    else if (tool) setTripTool(tool);
    setHover(undefined);
    setDrawer(undefined);
  }
  function openProof() {
    proofJump.current=true;
    openTab(4);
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
      else if (key==="v" && !playingRuns) {
        if (scenarioMode) {
          const index = VEHICLE_PROFILE_IDS.indexOf(vehicleClass);
          chooseVehicleClass(VEHICLE_PROFILE_IDS[(index + 1) % VEHICLE_PROFILE_IDS.length]!);
        } else setVehicle(vehicle==="2WD" ? "4X4" : "2WD");
      }
      else if (scenarioMode && (key==="arrowleft" || key==="arrowright")) {
        setScrubHour(hour => Math.max(0, Math.min(35, hour + (key==="arrowleft" ? -1 : 1))));
      }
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
  const copilotForecastContext: CopilotForecastContext | undefined = !scenarioMode && head
    ? (mode === "LIVE"
        ? { mode: "LIVE", date: head.windowDate, slot, runTimeUtc: head.runTimeUtc }
        : { mode, date: head.windowDate, slot, ...(model.session ? { replayId: model.session } : {}), runTimeUtc: head.runTimeUtc })
    : undefined;
  const copilotDateLabel = !scenarioMode && head
    ? new Date(head.windowDate + "T00:00Z").toLocaleDateString("en-GB", {
        day: "numeric", month: "short", year: "numeric", timeZone: "UTC"
      })
    : undefined;
  const copilotContextLabel = scenarioForecast ? scenarioForecast.label
    : `${mode === "LIVE" ? "Live forecast" : "Replay forecast"}${copilotDateLabel ? ` · ${copilotDateLabel}` : ""}`;
  return <>
    <header data-scrolled={scrolled}><div className="wrap appBar">
      <div className="brand flex items-center gap-2"><PortalMark/></div>
      <div className="appBarActions">
        {scenarioMode
          ? <span className="sourceStamp" data-source="SIMULATED_REPLAY" role="status"><History size={13} aria-hidden="true"/>Simulated replay</span>
          : receiptStateInfo.local
            ? <span className="sourceStamp" data-source="LOCAL_FIXTURE" role="status">Local fixture</span>
            : null}
        <ModeSwitcher view={view} mode={mode} busy={busy} choose={next=>{setComparison(undefined);select(next);}} chooseView={chooseView}/>
        <button className="accountEntry" type="button" aria-haspopup="dialog" onClick={()=>setAccount(true)}
          aria-label={"Profile and saved trips · "+displayName+" · "+savedCount}>
          <Avatar name={displayName}/><span className="accountLabel">{displayName}</span>{savedCount>0 && <span className="tripCount">{savedCount}</span>}</button>
      </div>
    </div>
    {!(model.initializing && !scenarioMode) && <div className="wrap route" data-scenario-mode={scenarioMode}>
      <h1 className={routeStyle === "classic" ? undefined : "crossingRouteHeading"}><span>{trip.origin}<small>{trip.reversed ? "3,120" : "2,050"} m</small></span>
        <button className="swap" aria-label="Swap travel direction" aria-pressed={trip.reversed}
          onClick={swapDirection}>
          {routeStyle !== "classic" && <span className="passTrail" aria-hidden="true">
            <span className="trailTerrain"/>
            <span className="trailMarker" key={trip.origin}/>
          </span>}
          <ArrowRightLeft aria-hidden="true"/>
        </button><span>{trip.destination}<small>{trip.reversed ? "2,050" : "3,120"} m</small></span>
      </h1>
      <div className="tripControls">
        {!scenarioMode && <WindowPicker model={model} choose={choose}/>}
        <VehicleClassSelector scenario={scenarioMode} value={vehicleClass} onChange={chooseVehicleClass}/>
      </div>
    </div>}
    </header>
    {(model.initializing && !scenarioMode) ? <main className="wrap" key="loading"><p className="panel placeholder" role="status">Loading forecast…</p></main> :
    <main className="wrap passJournal" key="forecast">
      {!scenarioMode && restoreNotice && <div role="status" className="error flex items-center gap-3"><TriangleAlert size={18}/>{restoreNotice}
        <button onClick={()=>setRestoreNotice("")}>Dismiss</button></div>}
      {!scenarioMode && model.notice.startsWith("Saved date") && <div role="status" className="error flex items-center gap-3"><TriangleAlert size={18}/>{model.notice}</div>}
      {!scenarioMode && returnNeedsReview && tab!==1 && (tab!==0 || !departure) && <div role="status" className="error flex items-center gap-3"><TriangleAlert size={18}/>
        {departure?.returnWarning ?? "Check both directions before you leave."}<button onClick={()=>openTab(1)}>Review return</button></div>}
      {!scenarioMode && error && <div role="alert" className="error flex items-center gap-3"><TriangleAlert size={18}/>{error}
        <button disabled={!!busy} onClick={model.retry}>Retry</button></div>}
      {scenarioMode && scenarioForecast ? <div id="crossing" className="scenarioHeroSlot">
        <ScenarioHero forecast={scenarioForecast} vehicleClass={vehicleClass}
          hourOffset={scrubHour} selectedCheckpoint={selectedCheckpoint} setSelectedCheckpoint={setSelectedCheckpoint}
          reversed={trip.reversed}
          onNavigate={target=>openScenarioTab(target==="lens" ? 2 : 1, target==="simulator" ? "trip" : target==="map" ? "map" : undefined)}/>
      </div> : <>
      {!scenarioMode && head && <RoadDecision mode={mode} date={date} vehicle={vehicle}/>}
      <section id="crossing" tabIndex={-1} data-slot={slot} data-verdict={roadRestricted && shown ? "HOLD" : conditionalGo ? "CAUTION" : head?.isStale ? "STALE_LKG" : model.elapsed ? "REVIEW" : signal ?? (busy ? "LOADING" : "UNAVAILABLE")} className={"hero panel crossingBoard " + (roadRestricted && shown ? "HOLD" : conditionalGo ? "CAUTION" : signal)} aria-live="polite">
        <div className="heroScene">
        <Range start={trip.start} sweep={sweep} head={shown} highlight={highlight} active={tab===0 ? selected ?? hover : undefined}
          hover={setHover} selected={selected} latestOnly={peek} quiet={signal==="STALE_LKG"}
          open={index=>{
            setTab(0);
            setHover(undefined);
            setComparison(undefined);
            setDrawer(selected===index ? undefined : index);
          }}/>
        <div className="story">
          {preview ? <div className="previewHead"><b>{preview.archived ? "Past forecast" : "Recalculated preview"} · {heroDateLabel}</b>
            <button onClick={()=>showStop(last)}>Back to latest</button></div> : mode==="LIVE" ? null : <ForecastContext model={model} date={date} dayIndex={heroDayIndex} localFixture={receiptStateInfo.local} onRoadAccess={()=>setRoadOpen(true)}/>}
          <div className="historyReading" key={shown?.runTimeUtc}>
          <div className="signal" key={vehicle}><strong>{title}</strong>{roadRestricted && shown ? <span>Road restriction</span> : conditionalGo ? <span>Conditional access</span> : reason && <span>{reason}</span>}</div>
          <p>{playingRuns && !head ? "Preparing the first forecast for this crossing…" : preview && head ? names[historyPoint(head)]+" · "+shown!.checkpoints[historyPoint(head)]!.snowfallCm.toFixed(2)+" cm snow. Portal low "+shown!.metrics.minPortalTempC.toFixed(1).replace("-","−")+"°C." : roadRestricted && shown ? <>Weather forecast: {shown.signal}. The district barred 2WD tourist vehicles on this route.</> : conditionalGo ? <>Weather forecast: {shown.signal}. A 4×4, advance booking and official permission were required.</> : (departure?.returnWarning && shown?.signal==="GO" ? "Weather looks favorable on the way out. Check your return before leaving." : cause(model,shown,adjusted)).replace(/-(?=\d)/g,"−")}</p>
          </div>
          {brief.message && <p className="heroBriefStatus" role="status">{brief.message}</p>}
          {shown && <CrossingMetrics snow={shown.metrics.maxPortalSnowfallCm}
            gust={Math.max(...shown.checkpoints.map(point=>point.gustKmh))}/>}
          <div className="sceneAction">
          {preview ? <button className="returnLatest" onClick={()=>showStop(last)}>Switch to latest to play/copy</button>
          : upcoming ? <button type="button" className="alternative" onClick={()=>setSlot(upcoming.slot)}>
            View {windows[upcoming.slot]!.time} IST <ArrowRight size={16}/>
          </button>
          : comparison?.to===slot && !busy && !error && signal!=="STALE_LKG" ?
            <div className="sceneNote comparisonNote" role="status">
              <b>{comparison.value}</b><small>{windows[comparison.from]!.name} → {windows[slot]!.name} · Forecast</small>
              <button type="button" onClick={()=>setComparison(undefined)}>Dismiss</button>
            </div>
          : alternative ? <button className="alternative" onClick={()=>recommend(alternative.slot)}>
            <span className="alternativeCopy">

              <span>Switch to {windows[alternative.slot]!.time} · <b className={alternative.signal}>GO</b></span>
            </span>
            <span className="alternativeArrow" aria-hidden="true"><ArrowRight size={18}/></span>
          </button> : null}
          </div>
          <div className="heroActions cleanActions">
            {audioAvailable ? <div className="heroAudioGroup">
              <button type="button" className="heroActionBtn heroListen" disabled={!!brief.pending}
                aria-label={brief.playing ? "Pause audio" : "Play audio"} title={brief.playing ? "Pause audio" : "Listen to brief audio"}
                onClick={()=>void brief.listen(brief.language)}>
                {brief.playing ? <Pause size={15} aria-hidden="true"/> : <Play size={15} aria-hidden="true"/>}<span className="heroActionLabel heroListenLabel">{brief.playing?"Pause":"Listen"}</span>
              </button>
              <div className="heroLangToggle" role="group" aria-label="Brief language" data-language={brief.language}>
                <button type="button" aria-label="English" aria-pressed={brief.language==="en"} onClick={()=>brief.setLanguage("en")}>EN</button>
                <button type="button" lang="hi" aria-label="Hindi" aria-pressed={brief.language==="hi"} onClick={()=>brief.setLanguage("hi")}>हिन्दी</button>
              </div>
            </div> : <button type="button" className="heroActionBtn heroBriefBtn" aria-label="Read brief" title="Read brief"
              onClick={()=>openTab(1,"brief")}><AudioLines size={15} aria-hidden="true"/><span className="heroActionLabel">Brief</span></button>}
            <button type="button" className="heroActionBtn" aria-label="Plan return" title="Plan return" onClick={()=>openTab(1)}><CalendarClock size={15} aria-hidden="true"/><span className="heroActionLabel">Return</span></button>
            <button type="button" className="heroActionBtn" aria-label="Share / WhatsApp" title="Share / WhatsApp" disabled={!head || !!busy} onClick={()=>setShareOpen(true)}>
              <Share2 size={15} aria-hidden="true"/><span className="heroActionLabel">Share</span></button>
            <button type="button" className="heroActionBtn heroSave" aria-pressed={saved} aria-label={saved ? "Saved" : "Save"} title={saved ? "Saved to trips" : "Save trip"} disabled={saveDisabled}
              onClick={saveCurrentTrip}>{saved ? <Check size={15} aria-hidden="true"/> : <Bookmark size={15} aria-hidden="true"/>}<span className="heroActionLabel">{saved ? "Saved" : "Save"}</span></button>
            <button type="button" className="heroInfoBtn" aria-label="Planning rules" title="Planning rules"
              disabled={!head || !!preview} onClick={()=>setRules(true)}><Info size={16} aria-hidden="true"/><span className="heroActionLabel">Rules</span></button>
          </div>
        </div>
        </div>
        <div className="instrumentFooter">
          {shown && <ThresholdGauge snowCm={shown.metrics.maxPortalSnowfallCm} tempC={shown.metrics.minPortalTempC} vehicle={vehicle}/>}
          <div className="historySlot">{head && <ForecastHistory forecast={head} index={preview ? stop! : last} choose={showStop}
          disabled={!!busy || head.isStale || model.elapsed}/>}</div>
        </div>
      </section>
      {mode==="LIVE" && <Horizon model={context.model} previewSignal={preview?.decision.signal}/>}
      <AudioPanel brief={brief} inDriver/>
      </>}
      {rules && <Rules model={model} close={()=>setRules(false)}/>}
      {shortcuts && <ShortcutHelp close={()=>setShortcuts(false)}/>}
      {watch && <Watch model={model} selection={selection} preview={!!preview} close={()=>setWatch(false)}/>}
      <div className="navTrustBar">
        <nav className="tabs" aria-label="Crossing tools">
          {NAV_TABS.map(([label,Icon],i)=>{
            if (!scenarioMode && (i === 2 || i === 3)) return null;
            return <button key={label} type="button" aria-label={label} aria-pressed={tab===i} onClick={event=>{
              if (scenarioMode) openScenarioTab(i); else openTab(i);
              event.currentTarget.scrollIntoView({block:"nearest",inline:"nearest"});
            }}>
              <Icon className="tabIcon" size={17} aria-hidden="true"/>
              <span className="tabLabel">{label}</span>
            </button>;
          })}
        </nav>
      </div>
      {tab===0 && (scenarioMode && scenarioForecast ? <ScenarioOverview forecast={scenarioForecast} vehicleClass={vehicleClass} hourOffset={scrubHour}
          setHourOffset={setScrubHour} selectedCheckpoint={selectedCheckpoint} setSelectedCheckpoint={setSelectedCheckpoint}
          reversed={trip.reversed}/> : <>
          {preview && <p className="latestContext">Latest published forecast below · Preview applies to the hero only</p>}
          {departure && <DepartureGuide plan={departure} vehicle={vehicle} now={model.now}
            choose={recommend}
            watch={()=>setWatch(true)} road={()=>setRoadOpen(true)} planner={()=>openTab(1)}/>}
          <Matrix order={trip.order} model={{...context.model,setSlot:choose}} focused={hover} peek={peek && canPeek} setPeek={setPeek} hover={setHover} index={drawer}
            inspect={setDrawer}/>
        </>)}
      {tab===0 && <TownComparison vehicle={vehicle}/>}
      {tab===0 && !scenarioMode && <div className="prove-it-jump-row">
        <button type="button" className="prove-it-jump" onClick={openProof}>
          Prove it yourself: run the 10 Dec 2026 AWS replay
          <ArrowRight size={16} aria-hidden="true"/>
        </button>
      </div>}
      {tab===0 && !scenarioMode && <RoadStatus onRoadAccess={()=>setRoadOpen(true)} mode={mode} date={date} vehicle={vehicle}/>}
      {tab===1 && <div className="localTools">
        <div className="localToolTabs" role="group" aria-label="Trip and map tools">
          {tripToolOptions.map(({id,label,Icon}) => <button key={id} type="button" aria-pressed={tripTool===id}
            onClick={()=>setTripTool(id)}><Icon size={15} aria-hidden="true"/>{label}</button>)}
        </div>
        {tripTool==="trip" && (scenarioMode && scenarioForecast
          ? <TripSimulator forecast={scenarioForecast} vehicleClass={vehicleClass}
              direction={direction} setDirection={changeDirection}/>
          : <>
              <Planner trip={trip} back={returnLeg?.slot ?? 3} setBack={next=>setReturn(date,next)} model={{...context.model,setSlot:choose}} context={context}/>
              {liveWatchReady && <button type="button" className="plannerWatchTrip" onClick={()=>setWatch(true)}>
                <Bhalu size={34}/>Watch trip with Bhalu
              </button>}
            </>)}
        {tripTool==="map" && (scenarioMode && scenarioForecast
          ? <CorridorMap forecast={scenarioForecast}
              vehicleClass={vehicleClass} hourOffset={scrubHour}
              selectedCheckpoint={selectedCheckpoint} setSelectedCheckpoint={setSelectedCheckpoint}/>
          : head
            ? <CorridorMap forecast={copilotForecastFromHead(head)}
                vehicleClass={vehicleClass} hourOffset={slot * 3}
                selectedCheckpoint={selectedCheckpoint} setSelectedCheckpoint={setSelectedCheckpoint}/>
            : <section className="panel simulationGate" role="status"><div className="simulationGateHead">
                <h2>Corridor Map</h2><p>A verified forecast is required to render the corridor map.</p>
              </div></section>)}
        {tripTool==="brief" && !scenarioMode && (head ? <Driver head={head} brief={brief}/>
          : <section className="panel simulationGate" role="status"><div className="simulationGateHead">
              <h2>Driver brief</h2><p>A verified live forecast is required to generate the driver brief.</p>
            </div></section>)}
      </div>}
      {tab===2 && scenarioMode && scenarioForecast && <SnowLens forecast={scenarioForecast}
        vehicleClass={vehicleClass} hourOffset={scrubHour}
        setHourOffset={setScrubHour} selectedCheckpoint={selectedCheckpoint} setSelectedCheckpoint={setSelectedCheckpoint}/>}
      {tab===3 && scenarioMode && scenarioForecast && <FieldSensor forecast={scenarioForecast}
        selectedCheckpoint={selectedCheckpoint} setSelectedCheckpoint={setSelectedCheckpoint}
        hourOffset={scrubHour} vehicleClass={vehicleClass}/>}
      {tab===4 && <ProveIt/>}
      {tab===4 && <div className="systemAuditAction">
        <button type="button" className="proofPill" data-state={receiptStateInfo.confirmed ? "verified" : "preview"}
          aria-haspopup="dialog" aria-label={`${receiptPillLabel} — open Audit and Proof drawer`} onClick={()=>setAuditOpen(true)}>
          <ShieldCheck size={15} aria-hidden="true"/>Audit &amp; Proof<span> · {receiptPillLabel}</span><ChevronDown size={14} aria-hidden="true"/>
        </button>
      </div>}
      {tab===4 && <ArchitectureFinOps/>}
      <AlpineFooter tab={tab} onOpenProof={openProof} onOpenShortcuts={()=>setShortcuts(true)}/>
    </main>}
    {account && <AccountPanel scenario={scenarioMode} context={context} close={()=>setAccount(false)}
      traveler={displayName} local={user.key!==guestKey} count={savedCount} cached={brief.tunnel==="ready"}
      active={vehicleClass} selectVehicle={id=>{
        chooseVehicleClass(id);
        profile.setDefaultVehicle(VEHICLE_PROFILES[id].legacyProfile);
      }} welcome={()=>{welcome();if(profile.signedIn) profile.signOut();}}/>}
    <ShareBriefDialog open={shareOpen} onClose={()=>setShareOpen(false)} preview={brief.content?.share ?? ""} link={tripLink(selection, window.location.href) ?? ""}/>
    <RoadAccessDialog open={roadOpen} onClose={()=>setRoadOpen(false)} selection={selection}/>
    <AuditProofDrawer open={auditOpen} onClose={()=>setAuditOpen(false)} model={model} cache={brief.cache} selection={selection} trip={trip} profile={profile} preview={!!preview}/>
    <CopilotDrawer open={copilotOpen} setOpen={setCopilotOpen} scenarioForecast={scenarioForecast}
      traveler={displayName} route={trip.outbound} destination={trip.destination} initialLanguage={brief.language}
      tripState={scenarioMode || !head ? undefined : head.isStale ? "STALE" : model.elapsed ? "REVIEW" : head.signal}
      forecastContext={copilotForecastContext} contextLabel={copilotContextLabel}
      vehicleClass={vehicleClass} setVehicleClass={chooseVehicleClass}
      checkpointId={selectedCheckpoint} setCheckpointId={setSelectedCheckpoint}
      hourOffset={scenarioMode ? scrubHour : slot * 3} setHourOffset={setScrubHour}/>
  </>;
}

createRoot(document.getElementById("root")!).render(<EntryGate>{(user,welcome)=><App user={user} welcome={welcome}/>}</EntryGate>);

