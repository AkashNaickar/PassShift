import { useEffect, useRef, useState } from "react";
import { CalendarDays, Copy, History, Link2, ShieldCheck, X } from "lucide-react";
import { windows } from "@passshift/shared/driver";
import { evaluateCorridorForVehicle } from "@passshift/shared/traveler";
import { formatRunIST } from "@passshift/shared/traveler";
import { journey } from "./journey";
import { Proof, ProofReceipt } from "./Proof";
import { tripId } from "./profileStore";
import { calendarTrip, changeText, legSnapshot, type LegSnapshot } from "./tripToolsHelpers";
import type { TripSelection } from "./tripContext";
import type { Corridor } from "./useCorridor";
import type { useProfile } from "./useProfile";

const historyKey = "passshift.last-seen.v1";

function loadPrevious(): Record<string, LegSnapshot> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(historyKey) ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, leg]) =>
      leg && ["GO","CAUTION","HOLD"].includes(leg.signal) && Number.isFinite(leg.snow) &&
      Number.isFinite(leg.low) && typeof leg.run === "string" && Number.isFinite(Date.parse(leg.run))));
  } catch {
    return {};
  }
}

function useModalDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const cancel = (event: Event) => { event.preventDefault(); closeRef.current(); };
    dialog.addEventListener("cancel", cancel);
    return () => dialog.removeEventListener("cancel", cancel);
  }, []);
  return ref;
}

export function ShareBriefDialog({ open, onClose, preview, link }: {
  open: boolean; onClose: () => void; preview: string; link: string;
}) {
  const ref = useModalDialog(open, onClose);
  const [status, setStatus] = useState("");
  useEffect(() => { if (open) setStatus(""); }, [open]);
  async function copy(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus(done);
    } catch {
      setStatus("Clipboard unavailable. Select the text to copy.");
    }
  }
  const hasPreview = !!preview;
  return <dialog ref={ref} className="auditModal shareDialog" aria-labelledby="share-title"
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <header className="overlayHead">
      <div>
        {hasPreview
          ? <><h2 id="share-title">Share &amp; WhatsApp</h2><p>Copy the brief into WhatsApp. Check road access before leaving.</p></>
          : <><h2 id="share-title">Share trip link</h2><p>The brief is unavailable for this window. Choose an upcoming window to share a forecast.</p></>}
      </div>
      <button type="button" className="overlayClose" aria-label="Close share dialog" onClick={onClose}><X size={20}/></button>
    </header>
    <div className="overlayBody">
      {hasPreview && <textarea readOnly aria-label="WhatsApp brief preview" value={preview} rows={9}/>}
      <p className="shareMeta">Trip links include only your route and travel settings.</p>
      <div className="overlayActions">
        {hasPreview && <button type="button" className="overlayPrimary" disabled={!preview}
          onClick={() => void copy(preview, "Brief copied")}><Copy size={15}/>Copy for WhatsApp</button>}
        <button type="button" className="overlaySecondary" disabled={!link}
          onClick={() => void copy(link, "Link copied")}><Link2 size={15}/>Copy link</button>
      </div>
      {link && <code className="shareLink">{link}</code>}
      <p role="status" className="overlayStatus">{status}</p>
    </div>
  </dialog>;
}

export function RoadAccessDialog({ open, onClose, selection }: {
  open: boolean; onClose: () => void; selection: TripSelection;
}) {
  const ref = useModalDialog(open, onClose);
  return <dialog ref={ref} className="auditModal roadDialog" aria-labelledby="road-title"
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <header className="overlayHead">
      <div><h2 id="road-title">Official road access</h2><p>Road access status and official district links.</p></div>
      <button type="button" className="overlayClose" aria-label="Close road access dialog" onClick={onClose}><X size={20}/></button>
    </header>
    <div className="overlayBody">
      <strong className="roadStatus">Road access — <span>Unknown</span></strong>
      <p>Selected crossing date {selection.date}. {selection.mode !== "LIVE"
        ? "This is a historical replay. Current official notices may describe a different date."
        : "No route-matched official notice with a verified publication date is available here."}</p>
      <p>Check current district information for restrictions, vehicle requirements and route coverage before you leave.</p>
      <div className="overlayActions">
        <a className="overlayPrimary" href="https://hplahaulspiti.nic.in/road-status/" target="_blank" rel="noopener noreferrer">District road status ↗</a>
        <a className="overlaySecondary" href="https://hplahaulspiti.nic.in/lahaul-spiti-police/" target="_blank" rel="noopener noreferrer">Travel advisory ↗</a>
      </div>
    </div>
  </dialog>;
}

function routeLine(trip: ReturnType<typeof journey>, selection: TripSelection) {
  const outbound = trip.outbound + " · " + selection.date + " · " + windows[selection.slot]!.time + " IST";
  const returnDate = selection.returnDate;
  const returnSlot = selection.returnSlot;
  const inbound = returnDate && returnSlot !== undefined
    ? trip.inbound + " · " + returnDate + " · " + windows[returnSlot]!.time + " IST" : "";
  return { outbound, inbound };
}

export function AuditProofDrawer({ open, onClose, model, cache, selection, trip, profile, preview }: {
  open: boolean; onClose: () => void; model: Corridor; cache: string; selection: TripSelection;
  trip: ReturnType<typeof journey>; profile: ReturnType<typeof useProfile>; preview: boolean;
}) {
  const ref = useModalDialog(open, onClose);
  const [previous] = useState(loadPrevious);
  const head = model.head;
  const ready = !!head && !preview && !model.busy && head.windowDate === selection.date && head.mode === selection.mode;
  const outbound = ready ? legSnapshot(head,selection.date,selection.slot) : undefined;
  const returnDay = selection.returnDate;
  const returnSlot = selection.returnSlot;
  const hasReturn = !!returnDay && returnSlot !== undefined;
  const rawReturn = returnDay === selection.date ? model.published
    : model.horizon.find(candidate => candidate?.windowDate === returnDay);
  const returnHead = rawReturn?.mode === selection.mode ? { ...rawReturn, windows: rawReturn.windows.map(leg => ({
    ...leg, ...evaluateCorridorForVehicle(leg, selection.vehicle)
  })) } : undefined;
  const inbound = ready && hasReturn ? legSnapshot(returnHead, returnDay, returnSlot) : undefined;
  const id = tripId(selection);

  useEffect(() => {
    if (!outbound) return;
    try {
      const latest = loadPrevious();
      delete latest[id + ":out"];
      latest[id + ":out"] = outbound;
      if (inbound) {
        delete latest[id + ":in"];
        latest[id + ":in"] = inbound;
      }
      localStorage.setItem(historyKey, JSON.stringify(Object.fromEntries(Object.entries(latest).slice(-80))));
    } catch {
      // Device storage is optional; the proof drawer still works in memory.
    }
  }, [id, outbound?.run, outbound?.signal, outbound?.snow, outbound?.low, inbound?.run, inbound?.signal, inbound?.snow, inbound?.low]);

  const lines = routeLine(trip, selection);
  const savedAssessment = profile.trips.find(item => item.id === id)?.assessment;
  const run = head ? formatRunIST(head.runTimeUtc) : undefined;
  function downloadCalendar() {
    const calendar = calendarTrip(selection);
    if (!calendar) return;
    const url = URL.createObjectURL(new Blob([calendar], { type: "text/calendar;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "passshift-" + selection.date + ".ics";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <dialog ref={ref} className="auditDrawer" aria-labelledby="audit-title"
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <header className="auditHead">
      <span className="auditMark" aria-hidden="true"><ShieldCheck size={20}/></span>
      <div>
        <h2 id="audit-title">Audit &amp; Proof</h2>
        <p>{run ? `${run.utc.slice(0,3)} run · ${run.date} · ${run.time} IST` : "Waiting for a verified forecast"}</p>
      </div>
      <button type="button" className="overlayClose" aria-label="Close audit and proof" onClick={onClose}><X size={20}/></button>
    </header>
    <div className="auditBody">
      <ProofReceipt model={model} embedded/>
      <section className="auditSection" aria-label="Changes since last visit">
        <h3><History size={16}/>Changes since last visit</h3>
        <div className="auditChangeCard">
          <p>{lines.outbound}</p>
          <strong>{changeText(previous[id + ":out"], outbound)}</strong>
          {hasReturn && <><p>{lines.inbound}</p><strong>{changeText(previous[id + ":in"], inbound)}</strong></>}
          {savedAssessment && <div className="auditSaved">
            <small>Saved assessment · {new Date(savedAssessment.publishedAtUtc).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</small>
            <span>Outbound {savedAssessment.outbound} → {outbound?.signal ?? "Unverified"}</span>
            {savedAssessment.inbound && <span>Return {savedAssessment.inbound} → {inbound?.signal ?? "Unverified"}</span>}
          </div>}
        </div>
        <p className="auditHint">Review conditions for each leg before crossing. Road access remains unverified.</p>
        {selection.mode === "LIVE" && <div className="auditCalendar">
          <div><b><CalendarDays size={15}/>Calendar (.ics)</b>
            <small>{hasReturn ? "Add both crossings as tentative events." : "Add this crossing as a tentative event."}</small>
          </div>
          <button type="button" className="overlaySecondary" onClick={downloadCalendar}>Download .ics</button>
        </div>}
      </section>
      <div className="auditProofLog">
        <Proof model={model} cache={cache}/>
      </div>
    </div>
  </dialog>;
}
