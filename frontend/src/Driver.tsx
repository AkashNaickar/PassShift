import { useEffect, useRef, useState } from "react";
import { Car, Copy, Volume2, Snowflake, Truck } from "lucide-react";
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
  const [language, setLanguage] = useState<Lang>("en");
  const active = useRef(0);
  useEffect(()=>{
    active.current++;
    const element = player.current;
    element?.pause();
    setPlaying(false);
    element?.removeAttribute("src");
    setRecord(undefined);
    setPending(false);
    setMessage("");
    setToast("");
  },[head?.runTimeUtc,head?.decisionDigest,head?.isStale,slot,mode,session,vehicle,elapsed,preview]);
  async function listen(lang: Lang) {
    if (!head || !canPlan(head,Date.now(),head.isStale) || pending) return;
    const id = ++active.current;
    setLanguage(lang);
    setRecord(undefined);
    setPending(true);
    setMessage("Preparing audio…");
    player.current?.pause();
    try {
      const data = await audio(head, windows[slot]!.id, lang, vehicle, session);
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
    if (!head || !canPlan(head,Date.now(),head.isStale)) return;
    try {
      await navigator.clipboard.writeText(journeyBrief(head,trip,vehicle));
      setToast("Copied!");
    } catch { setToast("Clipboard blocked. Allow clipboard access to copy."); }
    setTimeout(()=>setToast(""),2700);
  }
  return { reversed:trip.reversed, record, player, playing, setPlaying, language, message, pending, listen, copy, toast, elapsed, vehicle, baseline:model.baseline,
    disabled: preview || !head || !!model.busy || elapsed || !!head.isStale, cache: record ? record.cacheHit ? "HIT" : "MISS" : "" };
}
type Brief = ReturnType<typeof useBrief>;
function Equalizer() {
  return <span aria-hidden="true" className="equalizer"><i/><i/><i/><i/><i/></span>;
}
export function Controls({brief, full=false}:{brief:Brief; full?:boolean}) {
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
export function AudioPanel({brief}:{brief:Brief}) {
  return <>
    <div className="audioPanel" hidden={!brief.record && !brief.message}>
      <audio ref={brief.player} controls hidden={!brief.record} preload="none"
        onPlaying={()=>brief.setPlaying(true)} onWaiting={()=>brief.setPlaying(false)}
        onPause={()=>brief.setPlaying(false)} onEnded={()=>brief.setPlaying(false)} onError={()=>brief.setPlaying(false)}/>
      <div aria-live="polite">{brief.message}
        {brief.reversed && <strong className="audioCaption">Corridor summary · Manali–Sissu</strong>}
        {brief.record && <><b>{brief.playing && <Equalizer/>}Polly · {brief.record.cacheHit ? "S3 Cache HIT" : "Synthesized"}</b>
          <span lang={brief.language}>{brief.record.scriptText}</span></>}
      </div>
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
    <p>Portal low {head.metrics.minPortalTempC.toFixed(1)}°C at {guide.portal} · Corridor low {guide.low.toFixed(1)}°C at {guide.coldest} · {guide.wind}</p>
    {guide.ice && <div className="ice flex items-center gap-2"><Snowflake size={18}/>{guide.warning}</div>}
    <div className="vehicles">
      <div><b><Car size={20}/>2WD hatchback / sedan · {two.signal}</b>{two.signal==="GO" ?
        "Favourable forecast. Confirm local access before crossing." : two.adjusted ? two.verdictText : guide.two}</div>
      <div><b><Truck size={20}/>4×4 · {base.signal}</b>{base.signal==="GO" ?
        "Favourable forecast. Confirm access and take standard mountain precautions." : guide.four}</div>
    </div>
    <h2>Driver brief</h2>
    <div className="transcript">
      <b>{brief.reversed && "Corridor summary · Manali–Sissu · "}Audio script ({brief.language.toUpperCase()})</b>
      <blockquote lang={brief.language}>{buildDriverBrief(base,brief.language,brief.vehicle)}</blockquote>
    </div>
    <Controls brief={brief} full/>
  </section>;
}
