import { TunnelRadio } from "./AlpineMarks";
import { Fragment, useEffect, useRef, useState } from "react";
import { Car, Copy, Snowflake, Truck, Play, Pause } from "lucide-react";
import { canPlan, names, readiness, windows, type Lang } from "@passshift/shared/driver";
import { evaluateCorridorForVehicle } from "@passshift/shared/traveler";
import { audio, type AudioResult, type Head } from "./api";
import type { Journey } from "./journey";
import type { Corridor } from "./useCorridor";
import type { TripContext } from "./tripContext";
import { driverContent } from "./driverContent";
import { CorridorSignalStrip } from "./InstrumentViews";
import { activeClauseIndex, scriptClauses } from "./instruments";
import { readTunnelCache, storeTunnelCache, type TunnelCacheState } from "./tunnelCache";
import "./driver.css";

function isBusyAudioError(error: unknown) {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const status = typeof error === "object" && error !== null && "status" in error
    ? Number((error as { status?: unknown }).status) : undefined;
  return status === 429 || /\b429\b|too many requests|rate limit|demo is busy/i.test(message);
}

export function audioErrorMessage(error: unknown, lang: Lang) {
  if (isBusyAudioError(error)) return lang === "hi"
    ? "ऑडियो बदलने से पहले 5 सेकंड रुकें।"
    : "Please wait 5 seconds before switching audio.";
  return lang === "hi"
    ? "इस यात्रा के लिए ऑडियो उपलब्ध नहीं है। लिखित जानकारी देखें।"
    : "Audio is unavailable for this itinerary. Read the written brief.";
}

export function useBrief(model: Corridor, trip: Journey, preview:boolean, context?: TripContext) {
  const { head, mode, session, slot, elapsed, vehicle } = model;
  const player = useRef<HTMLAudioElement>(null);
  const [record,setRecord] = useState<AudioResult>();
  const [message,setMessage] = useState("");
  const [pending,setPending] = useState(false);
  const [playing,setPlaying] = useState(false);
  const [toast,setToast] = useState("");
  const [progress,setProgress] = useState(0);
  const [localLanguage, setLocalLanguage] = useState<Lang>("en");
  const [tunnel,setTunnel] = useState<TunnelCacheState | "checking">("checking");
  const [tunnelPending,setTunnelPending] = useState(false);
  const [tunnelError,setTunnelError] = useState("");
  const language = context?.profile.preferences.language ?? localLanguage;
  const selection = context?.selection;
  const returnHead = selection?.returnDate === head?.windowDate ? model.published :
    model.horizon.find(candidate=>candidate?.windowDate === selection?.returnDate);
  const content = head && driverContent(head,model.baseline ?? head,trip,vehicle,language,selection,returnHead,model.now);
  const disabled = preview || !content?.available || !!model.busy || elapsed;
  const hi = language === "hi";
  const audioUnavailable = hi ? "इस यात्रा के लिए ऑडियो उपलब्ध नहीं है। लिखित जानकारी देखें।" :
    "Audio is unavailable for this itinerary. Read the written brief.";
  const audioDisabled = disabled || !content?.audioSupported;
  const active = useRef(0);
  const canTunnel = !!head && !!content?.available && content.audioSupported;
  const tunnelMode = head?.mode;
  const tunnelRun = head?.runTimeUtc;
  const tunnelDate = head?.windowDate;
  useEffect(()=>{
    let alive = true;
    if (!canTunnel || !tunnelMode || !tunnelRun || !tunnelDate) {
      setTunnel("unsupported");
      setTunnelError("");
      return;
    }
    setTunnel("checking");
    setTunnelError("");
    void readTunnelCache({mode:tunnelMode,runTimeUtc:tunnelRun,windowDate:tunnelDate,slot,vehicle,lang:language})
      .then(state=>{ if (alive) setTunnel(state); });
    return ()=>{ alive = false; };
  },[canTunnel,tunnelMode,tunnelRun,tunnelDate,slot,vehicle,language]);
  useEffect(()=>{
    active.current++;
    const element = player.current;
    element?.pause();
    setPlaying(false);
    setProgress(0);
    element?.removeAttribute("src");
    setRecord(undefined);
    setPending(false);
    setMessage("");
    setToast("");
  },[head?.runTimeUtc,head?.decisionDigest,head?.isStale,slot,mode,session,vehicle,elapsed,preview,head?.windowDate,trip.reversed,language,selection?.returnDate,selection?.returnSlot,disabled]);
  function setLanguage(lang: Lang) {
    if (language === lang) return;
    active.current++;
    player.current?.pause();
    setLocalLanguage(lang);
    context?.profile.setPreferences({language:lang});
  }
  async function listen(lang: Lang) {
    if (lang !== language) { setLanguage(lang); return; }
    if (audioDisabled || !head || !content || !canPlan(head,Date.now(),head.isStale) || pending) return;
    if (record && lang===language && player.current) {
      if (!player.current.paused) player.current.pause();
      else try { await player.current.play(); setMessage(""); } catch { setMessage(audioUnavailable); }
      return;
    }
    const id = ++active.current;
    setProgress(0);
    setRecord(undefined);
    setPending(true);
    setMessage(hi ? "ऑडियो तैयार हो रहा है…" : "Preparing audio…");
    player.current?.pause();
    try {
      const data = await audio(head, windows[slot]!.id, lang, vehicle, session, model.dated);
      if (active.current !== id || !player.current || !canPlan(head,Date.now(),head.isStale)) return;
      if (data.scriptText !== content.canonicalScript) throw new Error("Brief changed");
      setRecord(data);
      player.current.src = data.audioUrl;
      setMessage("");
      try { await player.current.play(); }
      catch { if (active.current === id) setMessage(hi ? "सुनने के लिए प्ले दबाएँ।" : "Press play to listen."); }
    } catch (error) {
      if (active.current === id) setMessage(audioErrorMessage(error, lang));
    } finally {
      if (active.current === id) setPending(false);
    }
  }
  async function copy() {
    if (disabled || !head || !content || !canPlan(head,Date.now(),head.isStale)) return;
    const id = active.current;
    try {
      await navigator.clipboard.writeText(content.share);
      if (active.current === id) setToast(hi ? "पूर्वावलोकन कॉपी हुआ!" : "Preview copied!");
    } catch { if (active.current === id) setToast(hi ? "कॉपी विफल। पाठ चुनकर कॉपी करें।" : "Clipboard blocked. Select and copy the preview manually."); }
    setTimeout(()=>{ if (active.current === id) setToast(""); },2700);
  }
  async function cacheTunnelBrief() {
    if (!head || !content || tunnelPending || !canTunnel || model.busy || elapsed) return;
    if (!canPlan(head, Date.now(), head.isStale)) {
      setTunnelError("Audio cache is available for an upcoming crossing window.");
      return;
    }
    const id = active.current;
    setTunnelPending(true);
    setTunnelError("");
    try {
      const data = await audio(head, windows[slot]!.id, language, vehicle, session, model.dated);
      if (active.current !== id) return;
      if (data.scriptText !== content.canonicalScript) throw new Error("Brief changed");
      const snapshot = {
        cachedAt: new Date().toISOString(), mode: head.mode, runTimeUtc: head.runTimeUtc,
        windowDate: head.windowDate, slot, vehicle, language, script: content.script, share: content.share,
        decisionDigest: head.windows[slot]?.decisionDigest ?? head.decisionDigest
      };
      const state = await storeTunnelCache({mode:head.mode,runTimeUtc:head.runTimeUtc,windowDate:head.windowDate,
        slot,vehicle,lang:language}, snapshot, data.audioUrl);
      if (active.current !== id) return;
      setTunnel(state);
      if (state !== "ready") setTunnelError("Offline cache is unavailable in this browser.");
    } catch (error) {
      if (active.current === id) setTunnelError(isBusyAudioError(error)
        ? audioErrorMessage(error, language)
        : "Unable to cache this brief for the tunnel. Try again.");
    } finally {
      if (active.current === id) setTunnelPending(false);
    }
  }
  return { reversed:trip.reversed, record, player, playing, setPlaying, progress, setProgress, language, setLanguage, message, pending, listen, copy, toast, elapsed, vehicle, baseline:model.baseline,
    disabled, audioDisabled, audioUnavailable, content, cache: record ? record.cacheHit ? "HIT" : "MISS" : "",
    tunnel, tunnelPending, tunnelError, canTunnel, cacheTunnelBrief };
}
type Brief = ReturnType<typeof useBrief>;
function Equalizer() {
  return <span aria-hidden="true" className="equalizer"><i/><i/><i/><i/><i/><i/><i/></span>;
}
export function Controls({brief, full=false}:{brief:Brief; full?:boolean}) {
  const hi = brief.language === "hi";
  return <div className="briefActions">
    <div className={"controls " + (full ? "playerControls" : "briefQuickControls")}>
    <button className="playPause" disabled={brief.audioDisabled || brief.pending}
      aria-label={brief.playing ? "Pause audio" : "Play audio"} onClick={()=>brief.listen(brief.language)}>
      {brief.playing ? <Pause size={19}/> : <Play size={19}/>}
      {brief.playing ? (hi ? "रोकें" : "Pause") : (hi ? "सुनें" : "Listen")}
    </button>
    <div className="languages languageToggle" role="group" aria-label="Brief language" data-language={brief.language}>
      <button aria-pressed={brief.language==="en"} onClick={()=>brief.setLanguage("en")}>English</button>
      <button lang="hi" aria-pressed={brief.language==="hi"} onClick={()=>brief.setLanguage("hi")}>हिन्दी</button>
    </div>
    {full && <div className="playerStatus" role="status">
      {brief.message || (brief.record && <strong className="speakingPill" data-playing={brief.playing}>
        {brief.playing && <Equalizer/>}
        <span>{brief.playing ? (hi ? "चल रहा है" : "Playing") : (hi ? "ऑडियो तैयार है" : "Audio ready")}</span>
      </strong>)}
    </div>}
    <button disabled={brief.disabled} onClick={brief.copy}><Copy size={15}/>{hi ? "WhatsApp कॉपी करें" : full ? "Copy for WhatsApp" : "Copy"}</button>
    </div>
    {!brief.disabled && brief.audioDisabled && <small className="briefAudioNotice" role="status">{brief.audioUnavailable}</small>}
    {!brief.disabled && brief.content && <details className="briefCopyPreview">
      <summary>{hi ? "WhatsApp पूर्वावलोकन" : "WhatsApp preview"}</summary>
      <textarea readOnly lang={brief.language} aria-label="WhatsApp preview" value={brief.content.share} rows={9}/>
      <button type="button" onClick={brief.copy}><Copy size={15}/>{hi ? "पूर्वावलोकन कॉपी करें" : "Copy preview"}</button>
    </details>}
  </div>;
}
export function AudioPanel({brief, inDriver}:{brief:Brief;inDriver:boolean}) {
  return <>
    <div className="audioPanel" hidden={inDriver || (!brief.record && !brief.message)}>
      <audio ref={brief.player} hidden preload="none"
        onTimeUpdate={event=>{const {duration,currentTime}=event.currentTarget;brief.setProgress(duration>0 && Number.isFinite(duration) ? currentTime/duration : 0);}}
        onPlaying={()=>brief.setPlaying(true)} onWaiting={()=>brief.setPlaying(false)}
        onPause={()=>brief.setPlaying(false)} onEnded={()=>brief.setPlaying(false)} onError={()=>brief.setPlaying(false)}/>
      {!inDriver && <div aria-live="polite">{brief.message}
        {brief.record && <><b>{brief.playing && <Equalizer/>}{brief.playing ? "Speaking · "+(brief.language==="hi" ? "हिन्दी" : "EN") : "Polly"} · {brief.record.cacheHit ? "S3 Cache HIT" : "Synthesized"}</b>
          <span lang={brief.language}>{brief.record.scriptText}</span></>}
      </div>}
    </div>
    {brief.toast && <div className="toast" role="status">{brief.toast}</div>}
  </>;
}

export function Driver({head,brief}:{head:Head;brief:Brief}) {
  const [compact,setCompact] = useState(false);
  const hi = brief.language === "hi";
  if (brief.disabled) return <section className="panel driver">
    <h2>{hi ? "यात्रा की जानकारी रुकी हुई है" : "Driver brief paused"}</h2>
    <p>{hi ? "नया, सत्यापित पूर्वानुमान या आगामी समय चुनें।" : "Select a current, verified forecast and upcoming window."}</p>
  </section>;
  const base = brief.baseline ?? head;
  const guide = readiness(base);
  const gustCheckpoint = names[base.checkpoints.findIndex(point=>point.gustKmh===guide.gust)];
  const two = evaluateCorridorForVehicle(base,"2WD");
  const clauses = brief.content ? scriptClauses(brief.content.script) : [];
  const clauseLengths = clauses.map(clause=>clause.length);
  const activeClause = brief.playing && brief.record ? activeClauseIndex(clauseLengths,brief.progress) : -1;
  return <section className="panel driver" data-compact={compact}>
    <div className="driverHeading"><div className="radioTitle"><TunnelRadio playing={brief.playing}/><div><h2>{hi ? "यात्रा की जानकारी" : "Driver brief"}</h2>
      <p>{brief.content?.route} · {new Date(head.windowDate+"T00:00Z").toLocaleDateString(hi?"hi-IN":"en-GB",{day:"numeric",month:"short",timeZone:"UTC"})} · {windows[head.slot]!.time} IST · {brief.vehicle}</p></div></div>
      <button aria-pressed={compact} onClick={()=>setCompact(!compact)}>{compact ? (hi ? "विस्तृत दृश्य" : "Detailed view") : (hi ? "ड्राइवर मोड" : "Driver mode")}</button>
    </div>
    <div className="transcript">
      <b>{hi ? "प्रस्थान से पहले" : "Before departure"} · {brief.language.toUpperCase()} · {brief.content?.signal}</b>
      <blockquote lang={brief.language}>{clauses.map((clause,i)=><Fragment key={i}>{i>0 && " "}<span className={"scriptClause" + (i===activeClause ? " active" : "")}>{clause}</span></Fragment>)}</blockquote>
      {brief.record && <progress className="scriptProgress" aria-label="Audio playback progress" max={1} value={brief.progress}/>}
    </div>
    <Controls brief={brief} full/>
    <CorridorSignalStrip reversed={brief.reversed} cache={brief.tunnel} caching={brief.tunnelPending} canCache={brief.canTunnel}
      error={brief.tunnelError} onCache={()=>void brief.cacheTunnelBrief()}/>
    {!compact && <div className="driverComparison">
    <h2>Vehicle readiness</h2>
    <div className="telemetry">
      <div><small>Portal low</small><b>{head.metrics.minPortalTempC.toFixed(1).replace("-","−")}°C</b><span>{guide.portal}</span></div>
      <div><small>Corridor low</small><b>{guide.low.toFixed(1).replace("-","−")}°C</b><span>{guide.coldest}</span></div>
      <div data-gust={guide.gust>=40}><small>Peak 10m gust</small><b>{guide.gust.toFixed(1)} km/h</b><span>{gustCheckpoint}</span></div>
    </div>
    {guide.ice && <div className="ice flex items-center gap-2"><Snowflake size={18}/>{guide.warning}</div>}
    <div className="vehicles">
      <div data-signal={two.signal} data-selected={brief.vehicle==="2WD"}><b><Car size={20}/>2WD hatchback / sedan · {two.signal}</b>{two.signal==="GO" ?
        "Favourable forecast. Confirm local access before crossing." : two.adjusted ? two.verdictText : guide.two}</div>
      <div data-signal={base.signal} data-selected={brief.vehicle==="4X4"}><b><Truck size={20}/>4×4 · {base.signal}</b>{base.signal==="GO" ?
        "Favourable forecast. Confirm access and take standard mountain precautions." : guide.four}</div>
    </div>
    <p>{two.signal !== base.signal ? "2WD reaches a vehicle-specific threshold on the same forecast. 4×4 follows the base corridor rules." : "Both vehicles have the same planning verdict in this window."}</p>
    </div>}
  </section>;
}
