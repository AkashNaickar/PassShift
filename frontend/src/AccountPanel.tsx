import { SnowCar } from "./ScenarioExperience";
import { SavedTrail } from "./AlpineMarks";
import { useEffect, useRef, useState } from "react";
import { Bell, Car, CalendarClock, ChevronRight, ShieldCheck, X } from "lucide-react";
import { VEHICLE_PROFILE_IDS, VEHICLE_PROFILES, type VehicleClassId } from "@passshift/shared";
import { Avatar } from "./Entry";

import { windows, windowPhase } from "@passshift/shared/driver";
import { evaluateCorridorForVehicle, type VehicleProfile } from "@passshift/shared/traveler";
import { journey } from "./journey";
import { tripId, type SavedTrip, type TripStatus } from "./profileStore";
import type { AccountPanelProps, TripSelection } from "./tripContext";
import type { Head } from "./api";
import "./account-panel.css";

function dateLabel(date: string, hi: boolean) {
  return new Intl.DateTimeFormat(hi ? "hi-IN" : "en-IN", {day:"numeric",month:"short",year:"numeric",timeZone:"UTC"}).format(new Date(date + "T00:00:00Z"));
}
function legLabel(selection: TripSelection, leg: "outbound" | "return", hi: boolean) {
  const date = leg === "outbound" ? selection.date : selection.returnDate;
  const slot = leg === "outbound" ? selection.slot : selection.returnSlot;
  if (!date || slot === undefined || !windows[slot]) return hi ? "विंडो उपलब्ध नहीं" : "Window unavailable";
  return `${dateLabel(date,hi)} · ${windows[slot].time} IST`;
}
function tripExpired(trip: SavedTrip, now: number) {
  const s = trip.selection;
  return windowPhase({mode:s.mode,windowDate:s.returnDate ?? s.date,slot:s.returnSlot ?? s.slot},now) === "ENDED";
}

function liveLeg(heads: readonly (Head | null | undefined)[], selection: TripSelection, leg: "outbound" | "return") {
  const date = leg === "outbound" ? selection.date : selection.returnDate;
  const slot = leg === "outbound" ? selection.slot : selection.returnSlot;
  const head = heads.find(head=>head && !head.isStale && head.mode===selection.mode && head.windowDate===date);
  const window = slot === undefined ? undefined : head?.windows[slot];
  return window && head ? {...window,...evaluateCorridorForVehicle(window,selection.vehicle),publishedAtUtc:head.publishedAtUtc} : undefined;
}

export function AccountPanel({context,close,scenario,traveler,local,count,cached,active,selectVehicle,welcome}:AccountPanelProps & {
  scenario:boolean; traveler:string; local:boolean; count:number; cached:boolean; active:VehicleClassId;
  selectVehicle:(id:VehicleClassId)=>void; welcome:()=>void;
}) {
  const [confirmExit,setConfirmExit]=useState(false);
  const {profile,selection,model} = context;
  const [status,setStatus] = useState<TripStatus>("saved");
  const [vehicle,setVehicle] = useState<VehicleProfile>("2WD");
  const [name,setName] = useState("");
  const [clearConfirm,setClearConfirm] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const hi = profile.preferences.language === "hi";
  const t = (en: string, hindi: string) => hi ? hindi : en;
  const mutable = !profile.signedIn || profile.status === "synced" || profile.status === "saving";
  const guest=!profile.signedIn && !local;
  const title=guest ? t("Welcome, traveller","स्वागत है, यात्री") : t("Hi, ","नमस्ते, ")+traveler;
  useEffect(() => {
    const element = dialog.current!;
    const opener = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  },[]);
  const future = profile.trips.filter(trip=>trip.status !== "completed" && trip.selection.mode === "LIVE" &&
    windowPhase({mode:"LIVE",windowDate:trip.selection.date,slot:trip.selection.slot},model.now) === "UPCOMING")
    .sort((a,b)=>a.selection.date.localeCompare(b.selection.date) || a.selection.slot-b.selection.slot);
  const upcoming = future[0];
  const filtered = (tab:TripStatus) => tab==="upcoming" ? future : profile.trips
    .filter(trip=>tab==="saved" || trip.status==="completed")
    .sort((a,b)=>a===upcoming ? -1 : b===upcoming ? 1 : b.savedAt.localeCompare(a.savedAt));
  const trips = filtered(status);
  const currentSaved = profile.trips.some(trip=>trip.id===tripId(selection));
  const heads = [model.published,...model.horizon];
  const outbound = liveLeg(heads,selection,"outbound");
  const inbound = liveLeg(heads,selection,"return");
  const save = () => {
    profile.saveTrip(selection,context.trip.outbound,outbound ? {publishedAtUtc:outbound.publishedAtUtc,outbound:outbound.signal,
      ...(inbound && {inbound:inbound.signal}),snowfallCm:outbound.metrics.maxPortalSnowfallCm,lowC:outbound.metrics.minPortalTempC} : undefined);
    setStatus("saved");
  };
  const changes = profile.trips.flatMap(trip=>{
    if (!trip.assessment) return [];
    const current = liveLeg(heads,trip.selection,"outbound");
    const returning = liveLeg(heads,trip.selection,"return");
    const labels: string[] = [];
    if (current && current.signal !== trip.assessment.outbound) labels.push(`${t("Outbound","जाना")} ${trip.assessment.outbound} → ${current.signal}`);
    if (returning && trip.assessment.inbound && returning.signal !== trip.assessment.inbound) labels.push(`${t("Return","वापसी")} ${trip.assessment.inbound} → ${returning.signal}`);
    if (current && trip.assessment.snowfallCm!==undefined && current.metrics.maxPortalSnowfallCm!==trip.assessment.snowfallCm)
      labels.push(`${t("Snow","बर्फ़")} ${trip.assessment.snowfallCm.toFixed(2)} → ${current.metrics.maxPortalSnowfallCm.toFixed(2)} cm`);
    if (current && trip.assessment.lowC!==undefined && current.metrics.minPortalTempC!==trip.assessment.lowC)
      labels.push(`${t("Portal low","पोर्टल न्यूनतम")} ${trip.assessment.lowC.toFixed(1)} → ${current.metrics.minPortalTempC.toFixed(1)}°C`);
    return labels.length ? [{trip,labels}] : [];
  });
  const resume = (s:TripSelection) => { close(); context.resume(s); };
  const statusLabel = (s:TripStatus) => s === "saved" ? t("All","सभी") : s === "upcoming" ? t("Upcoming","आगामी") : t("Completed","पूरी हुई");
  const openWatch = () => {close();context.openWatch();};
  const shifted=changes.length>0 || profile.changes.length>0;
  return <dialog ref={dialog} className="accountDrawer passport" aria-labelledby="account-title" onCancel={event=>{event.preventDefault();close();}}
    onClick={event=>{if (event.target===event.currentTarget && event.clientX<event.currentTarget.getBoundingClientRect().left) close();}}>
    <div className="passportTop">
      <div className="passportIdentity">
        <Avatar name={traveler}/>
        <div><h2 id="account-title">{title}</h2>
          <span data-guest={guest}>{guest ? t("Saved on this device","इस डिवाइस पर सहेजा गया") : local ? t("On-device profile","डिवाइस प्रोफ़ाइल") : t("Signed in","साइन इन")}</span>
        </div>
      <button className="accountClose" aria-label={t("Close account","खाता बंद करें")} onClick={close}><X size={21}/></button>
      </div>
      <div className="passportStats">
        <div>{t("Saved trips","यात्राएँ")}<strong>{count}</strong></div>
        <div>{t("Vehicle","वाहन")}<strong>{VEHICLE_PROFILES[active].shortLabel}</strong></div>
        <div>{t("Tunnel brief","सुरंग ब्रीफ़")}<strong data-ready={cached}>{cached?t("Offline ready","ऑफ़लाइन तैयार"):t("Not saved","सहेजा नहीं")}</strong></div>
      </div>
      {guest && <button className="passportLogin" onClick={welcome}>
        {t("Sync garage & trips","वाहन और यात्राएँ सिंक करें")}
        <strong>{t("Sign in","साइन इन")} →</strong>
      </button>}
    </div>
    <div className="accountBody">
      {profile.error && <div className="accountStatus accountError" role="alert">{profile.error} {profile.configured && <button className="accountButton" onClick={()=>void profile.retrySync()}>{t("Retry","फिर कोशिश करें")}</button>}</div>}
      {!profile.storageAvailable && <p className="accountStatus accountError" role="alert">{t("Device storage is unavailable. Changes may be lost when you close this page.","डिवाइस संग्रहण उपलब्ध नहीं है। पृष्ठ बंद करने पर बदलाव मिट सकते हैं।")}</p>}

      <section className="accountCard">
        <h3><Car size={18}/>{t("My garage","मेरा गैराज")}</h3>
        <div className="passportGarage" role="group" aria-label={t("Default vehicle","डिफ़ॉल्ट वाहन")}>
          {VEHICLE_PROFILE_IDS.map(id=>{
            const car=VEHICLE_PROFILES[id];
            return <button type="button" key={id} disabled={!mutable} aria-pressed={active===id} onClick={()=>selectVehicle(id)}>
              <SnowCar id={id}/>
              <span>{id==="LOCAL_TAXI_4X4"?"Local 4×4":car.label}</span>
              {scenario && <small>{car.maxSnowCm+" cm · "+car.maxWindKmh+" km/h"}</small>}
            </button>;
          })}
        </div>
        <details className="namedCars"><summary><ChevronRight size={16} aria-hidden="true"/>{t("Saved vehicles","सहेजे गए वाहन")}</summary>
        {profile.garage.length>0 && <ul className="accountList">{profile.garage.map(item=><li key={item.id} className="accountRow"><div className="accountGroup"><strong className="accountRowTitle">{item.name}</strong><span className="accountBadge">{item.vehicle==='4X4'?'4×4':'2WD'}</span></div><div className="accountActions"><button className="accountButton" disabled={!mutable} onClick={()=>{profile.setDefaultVehicle(item.vehicle);model.setVehicle(item.vehicle);}}>{t("Use as default","डिफ़ॉल्ट बनाएँ")}</button><button className="accountButton accountRemove" disabled={!mutable} onClick={()=>profile.removeVehicle(item.id)}>{t("Remove","हटाएँ")}</button></div></li>)}</ul>}
        <form className="accountFields" onSubmit={event=>{event.preventDefault();if(name.trim()){profile.saveVehicle(name,vehicle);setName("");}}}>
          <label>{t("Vehicle name","वाहन का नाम")}<input value={name} onChange={event=>setName(event.target.value)} maxLength={60} required placeholder={t("e.g. Family SUV","जैसे पारिवारिक SUV")}/></label>
          <label>{t("Profile","प्रोफ़ाइल")}<select aria-label={t("Profile","प्रोफ़ाइल")} value={vehicle} onChange={event=>setVehicle(event.target.value as VehicleProfile)}><option value="2WD">2WD</option><option value="4X4">4×4</option></select></label>
          <button className="accountButton accountButtonFull" disabled={!name.trim() || !mutable} type="submit">{t("Save vehicle","वाहन सहेजें")}</button>
        </form>
        </details>
      </section>
      <section className="accountCard passportTrips">
        <div className="accountGroup">
        <h3><CalendarClock size={18}/>{t("My trips","मेरी यात्राएँ")}</h3>
          {currentSaved ? <span className="savedCount">{t("Saved","सहेजा")} · {profile.trips.length}</span> :
            <button className="accountButton saveCrossing" disabled={!mutable || context.preview || !!model.busy}
              onClick={save}>{t("+ Save current","+ यात्रा सहेजें")}</button>}
        </div>

        {!outbound && <p>{t("A fresh forecast is unavailable. Any saved crossing will need review before travel.","नया पूर्वानुमान उपलब्ध नहीं है। यात्रा से पहले सहेजी गई विंडो की समीक्षा करें।")}</p>}
        <div className="accountActions tripFilters" role="group" aria-label={t("Trip filters","यात्रा फ़िल्टर")}>
          {(["saved","upcoming","completed"] as const).map(s=><button key={s} className="accountButton" aria-pressed={status===s} onClick={()=>setStatus(s)}>{statusLabel(s)} · {filtered(s).length}</button>)}
        </div>
        {trips.length===0 ? <div className="passportEmpty"><SavedTrail/><p>{t("No trips in this view yet.","इस सूची में अभी कोई यात्रा नहीं है।")}</p></div> : <ul className="accountList">{trips.map(trip=><li className="accountRow journeyTicket" key={trip.id}>
          {trip===upcoming && <strong className="ticketCaption">{t("Next crossing","अगली यात्रा")}</strong>}
          {trip.status==="completed" && trip.selection.mode==="LIVE" && <span className="arrivalSeal">{journey(trip.selection.direction).destination} ✓</span>}
          <div className="accountGroup"><strong className="accountRowTitle">{journey(trip.selection.direction).origin}<span className="ticketLine" aria-hidden="true">→</span>{journey(trip.selection.direction).destination}</strong><span className="accountBadge">{trip.selection.vehicle==="4X4" ? "4×4" : "2WD"}</span></div>
          <p>{t("Outbound","जाना")} · {legLabel(trip.selection,"outbound",hi)}{trip.selection.returnDate && <><br/>{t("Return","वापसी")} · {legLabel(trip.selection,"return",hi)}</>}</p>
          <div className="accountRowMeta">{trip.selection.mode!=="LIVE" && <span className="accountBadge">{t("Replay","रीप्ले")}</span>}{tripExpired(trip,model.now) && <span className="accountBadge">{t("Window ended","विंडो समाप्त")}</span>}{trip.assessment && <span className="savedVerdict" data-signal={trip.assessment.outbound}>{t("Saved","अंतिम सहेजा निर्णय")} · {trip.assessment.outbound}{trip.assessment.inbound && ` / ${trip.assessment.inbound}`}</span>}</div>
          <div className="accountActions"><button className={"accountButton accountPrimary"+(trip===upcoming?" reviewNext":"")} onClick={()=>resume(trip.selection)}>{trip===upcoming ? t("Review upcoming trip","आगामी यात्रा देखें") : t("Resume","फिर खोलें")}</button>{trip.status==="saved" && trip.selection.mode==="LIVE" && !tripExpired(trip,model.now) && <button className="accountButton" disabled={!mutable} onClick={()=>profile.setTripStatus(trip.id,"upcoming")}>{t("Mark upcoming","आगामी चिह्नित करें")}</button>}{trip.status!=="completed" && <button className="accountButton" disabled={!mutable} onClick={()=>profile.setTripStatus(trip.id,"completed")}>{t("Mark completed","पूरी चिह्नित करें")}</button>}<button className="accountButton accountRemove" disabled={!mutable} onClick={()=>profile.removeTrip(trip.id)}>{t("Remove","हटाएँ")}</button></div>
          {trip.selection.mode==='LIVE' && trip.status!=='completed' && <div className="accountActions">{(["outbound","return"] as const).filter(leg=>leg==='outbound' || trip.selection.returnDate).map(leg=>{
            const date = leg==='outbound' ? trip.selection.date : trip.selection.returnDate!;
            const slot = leg==='outbound' ? trip.selection.slot : trip.selection.returnSlot!;
            const phase = windowPhase({mode:"LIVE",windowDate:date,slot},model.now);
            const id = `${trip.id}|${leg}`;
            const active = profile.alerts.some(alert=>alert.id===id && alert.status==='active');
            return phase==='UPCOMING' && <button key={leg} className="accountButton" disabled={!mutable || active} onClick={()=>profile.saveAlert({id,tripId:trip.id,leg,status:"active",consent:false})}>{active ? t("Monitoring saved","निगरानी सहेजी गई") : leg==='outbound' ? t("Track outbound in profile","जाने की निगरानी जोड़ें") : t("Track return in profile","वापसी की निगरानी जोड़ें")}</button>;
          })}</div>}
        </li>)}</ul>}
      </section>
      <section className="accountCard driftFeed" data-changed={shifted}>
        <div className="accountGroup">
          <h3><Bell size={16}/>{t("Forecast watch & alerts","पूर्वानुमान और अलर्ट")}</h3>
          <span className="shiftBadge">{shifted?t("Shift detected","बदलाव मिला"):t("All steady","स्थिर")}</span>
        </div>
        {!shifted && <p>{profile.alerts.length ? t("Saved crossings are steady","सहेजी यात्राएँ स्थिर हैं") :
          t("No monitored windows yet · Saved crossings are steady","निगरानी विंडो नहीं है · सहेजी यात्राएँ स्थिर हैं")}</p>}
        {changes.length>0 && <ul className="accountList">{changes.map(({trip,labels})=><li className="accountRow journeyTicket" key={trip.id}>
          {trip===upcoming && <strong className="ticketCaption">{t("Next crossing","अगली यात्रा")}</strong>}
          {trip.status==="completed" && trip.selection.mode==="LIVE" && <span className="arrivalSeal">{journey(trip.selection.direction).destination} ✓</span>}<strong className="accountRowTitle">{journey(trip.selection.direction).origin}<span className="ticketLine" aria-hidden="true">→</span>{journey(trip.selection.direction).destination}</strong><p>{labels.join(" · ")}</p><button className="accountButton" onClick={()=>resume(trip.selection)}>{t("Review trip","यात्रा देखें")}</button></li>)}</ul>}
        {profile.changes.length>0 && <ul className="accountList">{[...profile.changes].sort((a,b)=>b.at.localeCompare(a.at)).slice(0,5).map(change=>{const trip=profile.trips.find(trip=>trip.id===change.tripId);return <li className="accountRow" key={change.id}><p>{change.message}</p><small className="accountNote">{new Date(change.at).toLocaleString(hi?'hi-IN':'en-IN',{timeZone:'Asia/Kolkata'})} IST</small>{trip && <button className="accountButton" onClick={()=>resume(trip.selection)}>{t("Review trip","यात्रा देखें")}</button>}</li>;})}</ul>}
        {profile.alerts.length>0 && <ul className="accountList">{profile.alerts.map(alert=>{const trip=profile.trips.find(trip=>trip.id===alert.tripId);return <li className="accountRow" key={alert.id}><div className="accountGroup"><strong className="accountRowTitle">{alert.leg==='return' ? t("Return","वापसी") : t("Outbound","जाना")}</strong><span className="accountBadge" data-active={alert.status==='active'}>{alert.status==='active' ? t("Monitoring record","निगरानी रिकॉर्ड") : t("Cancelled","रद्द")}</span></div>{trip ? <p>{journey(trip.selection.direction).outbound} · {legLabel(trip.selection,alert.leg,hi)}</p> : <p>{t("Associated trip unavailable.","संबंधित यात्रा उपलब्ध नहीं है।")}</p>}{alert.status==='active' && <button className="accountButton accountRemove" disabled={!mutable} onClick={()=>profile.cancelAlert(alert.id)}>{t("Cancel monitoring record","निगरानी रिकॉर्ड रद्द करें")}</button>}</li>;})}</ul>}
        {selection.mode==='LIVE' && !context.preview && <button className="accountButton accountButtonFull" onClick={openWatch}>{t("Manage email watch","ईमेल निगरानी प्रबंधित करें")}</button>}
        <small>{t("Email alerts require separate confirmation & unsubscribe.","ईमेल की पुष्टि और सदस्यता रद्द करना अलग है।")}</small>
      </section>
      <section className="accountCard passportSession" aria-label={t("Preferences & session","प्राथमिकताएँ और सत्र")}>
        <div className="accountGroup">
          <h3>{t("Briefing language","ब्रीफ़ की भाषा")}</h3>
          <div className="passportLanguage" role="group" aria-label={t("Language preference","भाषा प्राथमिकता")}>
            <button aria-pressed={!hi} disabled={!mutable} onClick={()=>profile.setPreferences({language:"en"})}>English</button>
            <button lang="hi" aria-pressed={hi} disabled={!mutable} onClick={()=>profile.setPreferences({language:"hi"})}>हिन्दी</button>
          </div>
        </div>
        <p>{guest ? t("On-device guest profile","डिवाइस पर अतिथि प्रोफ़ाइल") :
          local ? t("On-device profile","डिवाइस प्रोफ़ाइल") : t("Cloud profile","क्लाउड प्रोफ़ाइल")} · {t("Shared links carry route inputs only.","साझा लिंक में केवल मार्ग विवरण है।")}</p>
      {profile.signedIn && <div className="syncDetails">
        <h3><ShieldCheck size={18}/>{t("Account and sync","खाता और सिंक")}</h3>
        <div className="accountGroup"><span className="accountRowMeta">{profile.status==='synced' ? t("Synced","सिंक हो गया") : profile.status==='saving' ? t("Syncing changes…","बदलाव सिंक हो रहे हैं…") : profile.status==='loading' ? t("Loading profile…","प्रोफ़ाइल लोड हो रही है…") : t("Sync unavailable","सिंक उपलब्ध नहीं")}</span></div>
        {profile.importAvailable && <div className="accountRow"><strong className="accountRowTitle">{t("Bring your guest data?","अतिथि डेटा आयात करें?")}</strong><p>{profile.guest.trips.length} {t("trips","यात्राएँ")} · {profile.guest.garage.length} {t("vehicles","वाहन")} · {t("preferences","प्राथमिकताएँ")}. {t("Import saved plans and preferences. Email alert consent stays separate.","सहेजी योजनाएँ और प्राथमिकताएँ आयात करें। ईमेल अलर्ट की सहमति अलग रहती है।")}</p><div className="accountActions"><button className="accountButton accountPrimary" disabled={profile.status!=='synced'} onClick={profile.acceptImport}>{t("Import guest data","अतिथि डेटा आयात करें")}</button><button className="accountButton" onClick={profile.declineImport}>{t("Keep on device","डिवाइस पर रखें")}</button></div></div>}
      </div>}
        {confirmExit || clearConfirm ? <>
          <p role="status">{clearConfirm ? t("Clear saved trips, vehicles and preferences on this device?","इस डिवाइस से सहेजी यात्राएँ, वाहन और प्राथमिकताएँ मिटाएँ?") :
            t("Return to the welcome screen? Saved trips will be kept.","स्वागत स्क्रीन पर लौटें? यात्राएँ सहेजी रहेंगी।")}</p>
          <div className="sessionTools">
            {clearConfirm ? <button className="accountButton accountRemove" onClick={()=>{profile.clearGuest();setClearConfirm(false);}}>{t("Confirm clear","मिटाने की पुष्टि करें")}</button> :
              <button className="accountButton accountPrimary" onClick={welcome}>{t("Continue","जारी रखें")}</button>}
            <button className="accountButton" onClick={()=>{setConfirmExit(false);setClearConfirm(false);}}>{t("Cancel","रद्द करें")}</button>
          </div>
        </> : <div className="sessionTools">
          <button className="accountButton" onClick={()=>setConfirmExit(true)}>{guest ? t("Welcome screen","स्वागत स्क्रीन") : t("Sign out / Switch account","साइन आउट / खाता बदलें")}</button>
          {guest && <button className="accountButton accountRemove" onClick={()=>setClearConfirm(true)}>{t("Clear guest data","अतिथि डेटा मिटाएँ")}</button>}
        </div>}
      </section>
    </div>
  </dialog>;
}
