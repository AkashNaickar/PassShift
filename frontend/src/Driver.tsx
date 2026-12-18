import { useEffect, useRef, useState } from "react";
import { Car, Copy, Volume2, Snowflake, Truck, Play, Pause } from "lucide-react";
import { buildDriverBrief, canPlan, readiness, windows, type Lang } from "@passshift/shared/driver";
import { evaluateCorridorForVehicle } from "@passshift/shared/traveler";
import { audio, type AudioResult, type Head } from "./api";
import { journeyBrief, type Journey } from "./journey";
import type { Corridor } from "./useCorridor";

export function useBrief(model: Corridor, trip: Journey, preview:boolean) {
  const { head, mode, session, slot, elapsed, vehicle } = model;
  const player = useRef<HTMLAudioElement>(null);
  const [record,setRecord] = useState<AudioResult>();
  const [message,setMessage] = useState("");
  const [pending,setPending] = useState(false);
  const [playing,setPlaying] = useState(false);
  const [toast,setToast] = useState("");
  const [progress,setProgress] = useState(0);
  const [language, setLanguage] = useState<Lang>("en");
  const active = useRef(0);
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
  },[head?.runTimeUtc,head?.decisionDigest,head?.isStale,slot,mode,session,vehicle,elapsed,preview,head?.windowDate]);
  async function listen(lang: Lang) {
    if (preview || !head || !canPlan(head,Date.now(),head.isStale) || pending) return;
    if (record && lang===language && player.current) {
      if (!player.current.paused) player.current.pause();
      else try { await player.current.play(); } catch { setMessage("Audio unavailable. Check the written brief."); }
      return;
    }
    const id = ++active.current;
    setLanguage(lang);
    setRecord(undefined);
    setPending(true);
    setMessage("Preparing audio…");
    player.current?.pause();
    try {
      const data = await audio(head, windows[slot]!.id, lang, vehicle, session, model.dated);
      if (active.current !== id || !player.current || !canPlan(head,Date.now(),head.isStale)) return;
      if (data.scriptText !== buildDriverBrief(model.baseline ?? head,lang,vehicle)) throw new Error("Brief changed");
      setRecord(data);
      player.current.src = data.audioUrl;
      setMessage("");
      try { await player.current.play(); }
      catch { if (active.current === id) setMessage("Press play to listen."); }
    } catch {
      if (active.current === id) setMessage("Audio unavailable. Check the written brief.");
    } finally {
      if (active.current === id) setPending(false);
    }
  }
  async function copy() {
    if (preview || !head || !canPlan(head,Date.now(),head.isStale)) return;
    try {
      await navigator.clipboard.writeText(journeyBrief(head,trip,vehicle));
      setToast("Copied!");
    } catch { setToast("Clipboard blocked. Allow clipboard access to copy."); }
    setTimeout(()=>setToast(""),2700);
  }
  return { reversed:trip.reversed, record, player, playing, setPlaying, progress, setProgress, language, message, pending, listen, copy, toast, elapsed, vehicle, baseline:model.baseline,
    disabled: preview || !head || !!model.busy || elapsed || !!head.isStale, cache: record ? record.cacheHit ? "HIT" : "MISS" : "" };
}
type Brief = ReturnType<typeof useBrief>;
function Equalizer() {
  return <span aria-hidden="true" className="equalizer"><i/><i/><i/><i/><i/><i/><i/></span>;
}
export function Controls({brief, full=false}:{brief:Brief; full?:boolean}) {
  if (full) return <div className="controls playerControls">
    <button className="playPause" disabled={brief.disabled || brief.pending}
      aria-label={brief.playing ? "Pause audio" : "Play audio"} onClick={()=>brief.listen(brief.language)}>
      {brief.playing ? <Pause size={19}/> : <Play size={19}/>}
    </button>
    <div className="languages languageToggle" role="group" aria-label="Brief language" data-language={brief.language}>
      <button aria-pressed={brief.language==="en"} disabled={brief.disabled || brief.pending} onClick={()=>brief.listen("en")}>EN</button>
      <button lang="hi" aria-pressed={brief.language==="hi"} disabled={brief.disabled || brief.pending} onClick={()=>brief.listen("hi")}>हिन्दी</button>
    </div>
    <button disabled={brief.disabled} onClick={brief.copy}><Copy size={15}/>Copy WhatsApp Brief</button>
  </div>;
  return <div className="controls">
    <div className="languages">
      <button disabled={brief.disabled || brief.pending} onClick={()=>brief.listen("en")}>
        <Volume2 size={16}/>{brief.reversed ? "Corridor audio (EN" : "Listen EN"}</button>
      <span aria-hidden="true">·</span><button aria-label="Listen HI" disabled={brief.disabled || brief.pending}
        onClick={()=>brief.listen("hi")}>HI{brief.reversed && ")"}</button>
    </div>
    <button disabled={brief.disabled} onClick={brief.copy} aria-label={full ? "Copy WhatsApp Brief" : "Copy brief"}><Copy size={15}/>{full ? "Copy WhatsApp Brief" : "Copy"}</button>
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
        {brief.reversed && <strong className="audioCaption">Corridor summary · Manali–Sissu</strong>}
        {brief.record && <><b>{brief.playing && <Equalizer/>}{brief.playing ? "Speaking · "+(brief.language==="hi" ? "हिन्दी" : "EN") : "Polly"} · {brief.record.cacheHit ? "S3 Cache HIT" : "Synthesized"}</b>
          <span lang={brief.language}>{brief.record.scriptText}</span></>}
      </div>}
    </div>
    {brief.toast && <div className="toast" role="status">{brief.toast}</div>}
  </>;
}

export function Driver({head,brief}:{head:Head;brief:Brief}) {
  if (brief.elapsed || head.isStale) return <section className="panel driver">
    <h2>Driver brief paused</h2>
    <p>{head.isStale ? "Waiting for a fresh forecast." : "This window has already started. Select an upcoming window."}</p>
  </section>;
  const base = brief.baseline ?? head;
  const guide = readiness(base);
  const two = evaluateCorridorForVehicle(base,"2WD");
  return <section className="panel driver">
    <h2>Vehicle readiness</h2>
    <div className="telemetry">
      <div><small>Portal low</small><b>{head.metrics.minPortalTempC.toFixed(1).replace("-","−")}°C</b><span>{guide.portal}</span></div>
      <div><small>Corridor low</small><b>{guide.low.toFixed(1).replace("-","−")}°C</b><span>{guide.coldest}</span></div>
      <div data-gust={guide.gust>=40}><small>Peak 10m gust</small><b>{guide.gust.toFixed(1)} km/h</b></div>
    </div>
    {guide.ice && <div className="ice flex items-center gap-2"><Snowflake size={18}/>{guide.warning}</div>}
    <div className="vehicles">
      <div data-signal={two.signal}><b><Car size={20}/>2WD hatchback / sedan · {two.signal}</b>{two.signal==="GO" ?
        "Favourable forecast. Confirm local access before crossing." : two.adjusted ? two.verdictText : guide.two}</div>
      <div data-signal={base.signal}><b><Truck size={20}/>4×4 · {base.signal}</b>{base.signal==="GO" ?
        "Favourable forecast. Confirm access and take standard mountain precautions." : guide.four}</div>
    </div>
    <h2>Driver brief</h2>
    <div className="transcript">
      <b>{brief.reversed && "Corridor summary · Manali–Sissu · "}Audio script ({brief.language.toUpperCase()})</b>
      <blockquote lang={brief.language}>{buildDriverBrief(base,brief.language,brief.vehicle)}</blockquote>
      {brief.record && <progress className="scriptProgress" aria-label="Audio playback progress" max={1} value={brief.progress}/>}
    </div>
    <Controls brief={brief} full/>
    <div className="audioCaption" role="status">{brief.message}{brief.record && <strong>
      {brief.playing && <Equalizer/>}{brief.playing ? "Speaking · "+(brief.language==="hi" ? "हिन्दी" : "EN") : "Polly"} · {brief.record.cacheHit ? "S3 Cache HIT" : "Synthesized"}
    </strong>}</div>
  </section>;
}
