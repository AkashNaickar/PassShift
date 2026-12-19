import { useEffect, useRef, useState } from "react";
import { Bookmark, CalendarDays, History, Link2, ShieldAlert, X } from "lucide-react";
import { windows } from "@passshift/shared/driver";
import { evaluateCorridorForVehicle } from "@passshift/shared/traveler";
import { calendarTrip, changeText, legSnapshot, tripLink, tripQuery, type LegSnapshot } from "./tripToolsHelpers";
import { tripId } from "./profileStore";
import type { TripToolsProps } from "./tripContext";
import "./tripTools.css";

const roadStatus = "https://hplahaulspiti.nic.in/road-status/";
const advisory = "https://hplahaulspiti.nic.in/travel-advisory/";
const historyKey = "passshift.last-seen.v1";
type Previous = Record<string, LegSnapshot>;

function loadPrevious(): Previous {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(historyKey) ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([,leg]) =>
      leg && ["GO","CAUTION","HOLD"].includes(leg.signal) && Number.isFinite(leg.snow) &&
      Number.isFinite(leg.low) && typeof leg.run === "string" && Number.isFinite(Date.parse(leg.run))));
  } catch {
    return {};
  }
}

export function TripTools({context}: TripToolsProps) {
  const {model,selection,trip,profile,preview} = context;
  const [panel,setPanel] = useState<"share"|"changes"|"calendar"|"advisory">();
  const [copyState,setCopyState] = useState("");
  const [shareLanguage,setShareLanguage] = useState<"en"|"hi">("en");
  const [previous] = useState(loadPrevious);
  const dialog = useRef<HTMLDialogElement>(null);
  const id = tripId(selection);
  const head = model.head;
  const valid = !!tripQuery(selection);
  const ready = valid && !preview && !model.busy && head?.windowDate === selection.date && head.mode === selection.mode;
  const outbound = ready ? legSnapshot(head,selection.date,selection.slot) : undefined;
  const returnDay = selection.returnDate;
  const returnSlot = selection.returnSlot;
  const rawReturn = returnDay === selection.date ? model.published :
    model.horizon.find(candidate => candidate?.windowDate === returnDay);
  const returnHead = rawReturn?.mode === selection.mode && {...rawReturn,windows:rawReturn.windows.map(leg => ({
    ...leg,...evaluateCorridorForVehicle(leg,selection.vehicle)
  }))};
  const inbound = ready && returnDay && returnSlot !== undefined ?
    legSnapshot(returnHead || undefined,returnDay,returnSlot) : undefined;
  const hasReturn = !!returnDay && returnSlot !== undefined;
  const saved = profile.data.trips.find(item => tripId(item.selection) === id);
  const assessmentAtSave = saved?.assessment;
  const share = valid ? tripLink(selection,window.location.href) : undefined;

  useEffect(() => {
    if (!outbound) return;
    try {
      const latest = loadPrevious();
      // Keep only a bounded history on this device. Never persist forecasts in share links.
      delete latest[id + ":out"];
      latest[id + ":out"] = outbound;
      if (inbound) {
        delete latest[id + ":return"];
        latest[id + ":return"] = inbound;
      }
      localStorage.setItem(historyKey,JSON.stringify(Object.fromEntries(Object.entries(latest).slice(-80))));
    } catch {
      // Guest planning works when device storage is unavailable.
    }
  },[id,outbound?.run,outbound?.signal,outbound?.snow,outbound?.low,inbound?.run,inbound?.signal,inbound?.snow,inbound?.low]);

  function open(next: NonNullable<typeof panel>) {
    setPanel(next);
    setCopyState("");
    dialog.current?.showModal();
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopyState("Copied");
    } catch {
      setCopyState("Select and copy the text manually.");
    }
  }

  function save() {
    const assessment = outbound && head ? {
      publishedAtUtc:head.publishedAtUtc, outbound:outbound.signal,
      ...(inbound && {inbound:inbound.signal}),
      snowfallCm:outbound.snow,lowC:outbound.low
    } : undefined;
    profile.saveTrip(selection,trip.outbound,assessment);

  }

  function download() {
    const calendar = calendarTrip(selection);
    if (!calendar) return;
    const url = URL.createObjectURL(new Blob([calendar],{type:"text/calendar;charset=utf-8"}));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "passshift-" + selection.date + ".ics";
    anchor.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  const legLine = (date: string, slot: number, route: string) =>
    route + " · " + date + " · " + windows[slot]!.time + " IST";
  const outboundLine = valid ? legLine(selection.date,selection.slot,trip.outbound) : "";
  const inboundLine = hasReturn && valid ? legLine(returnDay,returnSlot,trip.inbound) : "";
  const englishSummary = [selection.mode === "LIVE" ? "PassShift trip" : "PassShift historical replay",
    outboundLine + (outbound ? " · " + outbound.signal : " · Forecast unverified"),
    inboundLine && inboundLine + (inbound ? " · " + inbound.signal : " · Forecast unverified"),
    selection.vehicle, head && ready && "Published " + head.publishedAtUtc,
    "Road access unverified. Check " + roadStatus, share].filter(Boolean).join("\n");

  const hindiRoute = selection.direction === "MANALI_TO_SISSU" ? ["मनाली → सिस्सू","सिस्सू → मनाली"] : ["सिस्सू → मनाली","मनाली → सिस्सू"];
  const hindiSummary = valid ? [selection.mode === "LIVE" ? "PassShift यात्रा" : "PassShift ऐतिहासिक रीप्ले",
    legLine(selection.date,selection.slot,hindiRoute[0]!) + " · " + (outbound?.signal ?? "पूर्वानुमान असत्यापित"),
    hasReturn && legLine(returnDay,returnSlot,hindiRoute[1]!) + " · " + (inbound?.signal ?? "पूर्वानुमान असत्यापित"),
    selection.vehicle,head && ready && "प्रकाशित " + head.publishedAtUtc,
    "सड़क की स्थिति असत्यापित है। जाँचें " + roadStatus,share].filter(Boolean).join("\n") : "";
  const summary = shareLanguage === "hi" ? hindiSummary : englishSummary;

  return <div className="tripTools">
    <div className="tripToolRow" role="group" aria-label="Trip actions">
      <button disabled={!ready || !!saved || profile.status === "loading"} onClick={save}><Bookmark size={16}/>{saved ? "Saved" : "Save trip"}</button>
      <button disabled={!valid || preview} onClick={()=>open("share")}><Link2 size={16}/>Share trip</button>
      <button disabled={!valid} onClick={()=>open("changes")}><History size={16}/>Changes</button>
      <button disabled={!valid || preview} onClick={()=>open("calendar")}><CalendarDays size={16}/>Calendar</button>
      <button onClick={()=>open("advisory")}><ShieldAlert size={16}/>Road access <small>Unknown</small></button>
    </div>
    <span className="sr-only" role="status">{saved ? (profile.storageAvailable ? "Trip saved" : "Trip saved for this session only") : profile.error}</span>
    <dialog className="tripToolDialog" ref={dialog} onClose={()=>setPanel(undefined)}
      aria-label={panel === "share" ? "Share trip" : panel === "changes" ? "Changes since last visit" : panel === "calendar" ? "Calendar export" : "Official road access"}>
      <div className="tripToolDialogHead">
        <h2>{panel === "share" ? "Share trip" : panel === "changes" ? "Changes since last visit" : panel === "calendar" ? "Calendar export" : "Official road access"}</h2>
        <button aria-label="Close" onClick={()=>dialog.current?.close()}><X size={20}/></button>
      </div>
      {panel === "share" && <>
        <p>Recipients reopen the selected windows and check the forecasts available then.</p>
        <div className="tripShareLanguages" role="group" aria-label="Share language">
          <button aria-pressed={shareLanguage==="en"} onClick={()=>setShareLanguage("en")}>English</button>
          <button lang="hi" aria-pressed={shareLanguage==="hi"} onClick={()=>setShareLanguage("hi")}>हिन्दी</button>
        </div>
        <textarea readOnly aria-label="Trip sharing preview" value={summary} rows={8}/>
        <div className="tripToolDialogActions">
          <button onClick={()=>share && void copy(share)}>Copy trip link</button>
          <button onClick={()=>void copy(summary)}>Copy trip summary</button>
        </div>
        <p role="status">{copyState}</p>
      </>}
      {panel === "changes" && <>
        <p>{outboundLine}</p>
        <strong>{changeText(previous[id + ":out"],outbound)}</strong>
        {hasReturn && <><p>{inboundLine}</p><strong>{changeText(previous[id + ":return"],inbound)}</strong></>}
        {assessmentAtSave && <div className="tripSavedComparison">
          <p>Saved assessment · {new Date(assessmentAtSave.publishedAtUtc).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})} IST</p>
          <strong>Outbound {assessmentAtSave.outbound} → {outbound?.signal ?? "Unverified"}</strong>
          {hasReturn && <strong>Return {assessmentAtSave.inbound ?? "Unverified"} → {inbound?.signal ?? "Unverified"}</strong>}
        </div>}
        <p>Review conditions for each leg before crossing. Road access remains unverified.</p>
      </>}
      {panel === "calendar" && <>
        <p>{outboundLine}</p>{hasReturn && <p>{inboundLine}</p>}
        {selection.mode === "LIVE" ? <>
          <p>Calendar events use IST crossing times, with tentative status. Recheck conditions before departure.</p>
          <div className="tripToolDialogActions"><button onClick={download}>Download .ics</button></div>
        </> : <p>Calendar export is available for live travel dates only. This is a historical replay.</p>}
      </>}
      {panel === "advisory" && <>
        <strong>Road access · Unknown</strong>
        <p>Selected crossing date {selection.date}. {selection.mode !== "LIVE" ?
          "This is a historical replay. Current official notices may describe a different date." :
          "No route-matched official notice with a verified publication date is available here."}</p>
        <p>Check current district information for restrictions, vehicle requirements and route coverage before you leave.</p>
        <div className="tripToolDialogActions">
          <a href={roadStatus} target="_blank" rel="noopener noreferrer">District road status ↗</a>
          <a href={advisory} target="_blank" rel="noopener noreferrer">Travel advisory ↗</a>
        </div>
      </>}
    </dialog>
  </div>;
}


