import { AlpineStage } from "./AlpineStage";
import { useState, type ReactNode, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, MountainSnow } from "lucide-react";
import { VEHICLE_PROFILE_IDS, VEHICLE_PROFILES, type VehicleClassId } from "@passshift/shared";
import { windows } from "@passshift/shared/driver";
import { authConfigured, googleConfigured, signIn } from "./accountAuth";
import { clearChoice, enterGuest, initialTraveler, openDevice, savedClass, type Traveler } from "./deviceProfile";

import { initialTrip } from "./useTripSession";
import type { Preferences } from "./profileStore";

export function entryTrip(key:string,prefs:Preferences) {
  const q = new URLSearchParams(location.search);
  const mode = q.get("mode")?.toUpperCase();
  if (mode) q.set("mode",mode==="FLIP" ? "REPLAY" : mode);
  const full = ["date","slot","direction","returnSlot","returnDate"].some(k=>q.has(k));
  const raw = q.get("vehicle")?.toUpperCase();
  const requested = VEHICLE_PROFILE_IDS.find(id=>id===raw);
  const legacy = requested ? VEHICLE_PROFILES[requested].legacyProfile : raw;
  const slot = windows.findIndex((w,i)=>[String(i),w.time,w.id,w.time.slice(0,5),w.name.toLowerCase()].includes(q.get("window")?.toLowerCase() ?? ""));
  if (!full && (legacy==="4X4" || legacy==="2WD")) q.delete("vehicle");
  const trip = initialTrip(q.toString(),prefs,Date.now());
  if (!full && !trip.notice) {
    if (legacy==="4X4" || legacy==="2WD") trip.selection.vehicle=legacy;
    if (slot>=0) {
      trip.selection.slot=slot;
      delete trip.selection.returnSlot;
      delete trip.selection.returnDate;
      trip.autoDay=false;
    }
  }
  const preferred = full ? undefined : raw ? requested : savedClass(key);
  return {...trip,preferred:preferred && VEHICLE_PROFILES[preferred].legacyProfile===trip.selection.vehicle ? preferred : undefined};
}

export function Avatar({name}:{name:string}) {
  return <span className="passportAvatar" aria-hidden="true">{name==="Guest" ? <MountainSnow size={19}/> :
    name.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join("").toUpperCase()}</span>;
}

export function EntryGate({children}:{children:(user:Traveler,welcome:()=>void)=>ReactNode}) {
  const [user,setUser]=useState(initialTraveler);
  function welcome(){
    clearChoice();
    history.replaceState(null,"",location.pathname+"?welcome=1");
    setUser(null);
  }
  if (user) return children(user,welcome);
  return <Welcome enter={next=>{
    const url=new URL(location.href);
    url.searchParams.delete("welcome");
    history.replaceState(null,"",url);
    setUser(next);
  }}/>;
}

function Welcome({enter}:{enter:(user:Traveler)=>void}) {
  const cloud=authConfigured();
  const [signup,setSignup]=useState(false);
  const [visible,setVisible]=useState(false);
  const [vehicle,setVehicle]=useState<VehicleClassId>("2WD_HATCHBACK");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>,provider:"email"|"google"="email") {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      if (cloud) { await signIn(provider); return; }
      const name=String(data.get("name")??"").trim();
      if (signup && !name) throw new Error("Enter a display name.");
      enter(await openDevice(String(data.get("email")),String(data.get("password")),signup ? {name,vehicle}:undefined));
    } catch (e) {
      setError(e instanceof Error && !(e instanceof DOMException) ? e.message : "Unable to sign in here. You can continue as Guest.");
      setBusy(false);
    }
  }
  return <main className="entryPage">
    <AlpineStage/>
    <section className="entryStage">
      <div className="entryTop">
        <div className="entryBrand"><PortalMark/><span>PassShift</span><small>HIMACHAL PRADESH</small></div>
        <div className="entryIntro">
          <h1><span>Before you leave Manali,</span><span>know what's at the portal.</span></h1>
          <p>Track overnight snowfall shifts across five elevations before you hit the tunnel.</p>
        </div>
      </div>
      <div className="entryRuler">
        <span>Manali (2,050 m)</span>
        <span aria-hidden="true">—</span>
        <span>South Portal (3,060 m)</span>
        <span aria-hidden="true">—</span>
        <span style={{ color: '#F59E0B', letterSpacing: '0.06em', fontSize: '11px' }}>··· ATAL TUNNEL 9.02 KM ···</span>
        <span aria-hidden="true">—</span>
        <span>Sissu (3,120 m)</span>
      </div>
    </section>
    <section className="entryPane">
      <form className="entryCard" onSubmit={event=>void submit(event,(event.nativeEvent as SubmitEvent).submitter?.id==="googleEntry"?"google":"email")}>
        <div className="entryHeading">
          <h2>{signup?"Create your garage":"Access your corridor"}</h2>
          <p>Save vehicle thresholds, crossings &amp; offline briefs.</p>
        </div>
        {cloud ? <>
          <p>Sign in or create an account with our secure sign-in page.</p>
          <button disabled={busy} className="entryPrimary">Continue with email <ArrowRight size={18}/></button>
          {googleConfigured() && <button disabled={busy} id="googleEntry" className="entryGuest">Continue with Google</button>}
        </> : <>
          <div className="entrySwitch" data-create={signup}>{["Sign in","Create account"].map((label,i)=>
            <button type="button" key={label} disabled={busy} aria-pressed={signup===!!i} onClick={()=>{setSignup(!!i);setError("");setVisible(false);}}>{label}</button>)}</div>
          {signup && <label>Display name<input name="name" autoComplete="nickname" maxLength={40} required/></label>}
          <label>Email<input type="email" placeholder="you@example.com" name="email" autoComplete="username" required/></label>
          <label>Password<span className="entryPassword"><input placeholder="••••••••" name="password" autoComplete={signup?"new-password":"current-password"} minLength={8} required type={visible?"text":"password"}/>
            <button type="button" aria-label={visible?"Hide password":"Show password"} onClick={()=>setVisible(!visible)}>{visible?<EyeOff size={18}/>:<Eye size={18}/>}</button></span></label>
          {signup && <div role="group" aria-label="Default vehicle">Default vehicle<div className="entryCars">{VEHICLE_PROFILE_IDS.map((id,i)=>
            <button type="button" key={id} aria-pressed={vehicle===id} onClick={()=>setVehicle(id)}>{["2WD Hatch","2WD SUV","4×4","4×4+Chains"][i]}</button>)}</div></div>}
          {signup && <small>Use a unique device password of at least 8 characters.</small>}
          <button disabled={busy} className="entryPrimary">{busy?"Opening…":signup?"Create account":"Sign in to PassShift"} <ArrowRight size={18}/></button>
        </>}
        {error && <p role="alert">{error}</p>}
        <div className="entryQuick">
          <button type="button" className="entryGuest" disabled={busy} onClick={()=>enter(enterGuest())}>
            <span>Continue as Guest <ArrowRight size={18}/></span>
            <small>Explore Live, Dec 10 Flip, Whipsaw &amp; AWS Proof</small>
          </button>
        </div>
      </form>
      <small className="entryFoot">{!cloud && "On-device profile · "}No account required</small>
    </section>
  </main>;
}

export function PortalMark(){
  return <svg width="30" height="30" viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <rect width="32" height="32" rx="8" fill="#0C1626"/>
          <path d="M5.5 23.5L15 9.5C15.5 8.8 16.5 8.8 17 9.5L26.5 23.5H5.5Z" fill="#F8FAFC"/>
          <path d="M16 9L26.5 23.5H16V9Z" fill="#CBD5E1" opacity="0.45"/>
          <path d="M13 23.5V18.8C13 17.1 14.3 15.8 16 15.8C17.7 15.8 19 17.1 19 18.8V23.5H13Z" fill="#0C1626"/>
          <circle cx="16" cy="19.8" r="1.6" fill="#F59E0B"/>
        </svg>;
}
