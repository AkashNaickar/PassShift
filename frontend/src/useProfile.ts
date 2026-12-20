import { useEffect, useRef, useState } from "react";
import type { VehicleProfile } from "@passshift/shared";
import type { TripSelection } from "./tripContext";
import { authConfigured, googleConfigured, getSession, loadProfile, saveProfile, signIn, signOut } from "./accountAuth";
import { emptyProfile, guestKey, hasGuestData, importGuest, parseProfile, readGuest, syncEdits, tripId, upsert, writeGuest,
  type ProfileData, type ProfileEdit, type Preferences, type SavedTrip, type TripStatus, type TripAssessment, type ProfileAlert, type ProfileChange } from "./profileStore";
export type { ProfileData, Preferences, SavedTrip, TripStatus, TripAssessment, GarageVehicle, ProfileAlert, ProfileChange } from "./profileStore";

type Session = Awaited<ReturnType<typeof getSession>>;
type SyncStatus = "guest" | "loading" | "synced" | "saving" | "error";
function localGuest(key:string) {
  try { return readGuest(window.localStorage,key); }
  catch { return emptyProfile(); }
}
function persistGuest(data: ProfileData,key:string) {
  try { return writeGuest(window.localStorage,data,key); }
  catch { return false; }
}
export function useProfile(storageKey=guestKey) {
  const [guest,setGuest] = useState(()=>localGuest(storageKey));
  const guestRef = useRef(guest);
  const [data,setData] = useState<ProfileData>(emptyProfile);
  const [session,setSession] = useState<Session>(null);
  const owner = useRef<Session>(null);
  const [status,setStatus] = useState<SyncStatus>("guest");
  const [error,setError] = useState<string|null>(null);
  const [storageAvailable,setStorageAvailable] = useState(true);
  const [importDismissed,setImportDismissed] = useState(false);
  const generation = useRef(0);
  const ready = useRef(false);
  const pending = useRef<ProfileEdit[]>([]);
  const running = useRef(false);
  const refreshing = useRef(false);
  const configured = authConfigured();
  const google = googleConfigured();

  function resetAccount(message: string|null) {
    generation.current++;
    owner.current = null;
    ready.current = false;
    running.current = false;
    refreshing.current = false;
    pending.current = [];
    setSession(null);
    setData(emptyProfile());
    setImportDismissed(false);
    setStatus("guest");
    setError(message);
  }

  async function resetIfSessionChanged(token: number) {
    if (!owner.current) return false;
    const current = await getSession().catch(() => owner.current);
    if (generation.current !== token || current?.sub === owner.current?.sub) return false;
    resetAccount("Your session changed. Sign in to access your account.");
    return true;
  }

  async function flush() {
    if (!owner.current || !ready.current || running.current || refreshing.current || !pending.current.length) return;
    const token = generation.current;
    const subject = owner.current.sub;
    const active = () => generation.current === token && owner.current?.sub === subject;
    running.current = true;
    setStatus("saving");
    setError(null);
    try {
      while (active() && pending.current.length) {
        const edits = pending.current.slice();
        const result = await syncEdits(edits, async () => {
          const current = await getSession();
          if (current?.sub !== subject) throw new Error("Your session has expired. Sign in again.");
          return loadProfile(subject);
        }, async (version, profile) => {
          if ((await getSession())?.sub !== subject || !active()) throw new Error("Your session has changed.");
          return saveProfile(version,profile,subject);
        }, active);
        if (!result || !active()) return;
        pending.current.splice(0,edits.length);
        setData(pending.current.reduce((profile, edit) => edit(profile),result));
      }
      if (active()) setStatus("synced");
    } catch {
      if (active()) await resetIfSessionChanged(token);
      if (active()) {
        setError("Account changes have not synced. Retry while signed in.");
        setStatus("error");
      }
    } finally { if (active()) running.current = false; }
  }
  async function refresh() {
    const token = generation.current;
    if (!configured) return;
    if (running.current || refreshing.current) return;
    refreshing.current = true;
    setStatus("loading");
    setError(null);
    try {
      const current = await getSession();
      if (generation.current !== token) return;
      if (current?.sub !== owner.current?.sub) {
        pending.current = [];
        ready.current = false;
        setData(emptyProfile());
        setImportDismissed(false);
      }
      owner.current = current;
      setSession(current);
      if (!current) { ready.current = false; setStatus("guest"); return; }
      const remote = await loadProfile(current.sub);
      if (generation.current !== token || owner.current?.sub !== current.sub) return;
      ready.current = true;
      setData(pending.current.reduce((profile, edit) => edit(profile),parseProfile(remote.profile)));
      setStatus("synced");
      refreshing.current = false;
      void flush();
    } catch {
      if (generation.current === token) await resetIfSessionChanged(token);
      if (generation.current === token) {
        setStatus("error");
        setError("Account profile is unavailable. Retry to reconnect.");
      }
    } finally {
      if (generation.current === token) refreshing.current = false;
    }
  }
  useEffect(() => {
    void refresh();
    const check = () => resetIfSessionChanged(generation.current);
    const timer = configured ? window.setInterval(() => void check(), 30000) : undefined;
    const focus = () => void check();
    window.addEventListener("focus",focus);
    return () => {
      generation.current++;
      running.current = false;
      refreshing.current = false;
      window.clearInterval(timer);
      window.removeEventListener("focus",focus);
    };
  // Account configuration is fixed for this browser session.
  }, []);

  function edit(operation: ProfileEdit) {
    if (!owner.current) {
      const updated = operation(guestRef.current);
      guestRef.current = updated;
      setGuest(updated);
      setStorageAvailable(persistGuest(updated,storageKey));
      return;
    }
    if (!ready.current) { setError("Reload your account before editing."); return; }
    pending.current.push(operation);
    setData(current => operation(current));
    void flush();
  }
  function setPreferences(patch: Partial<Preferences>) {
    edit(current => ({...current,preferences:{...current.preferences,...patch}}));
  }
  function saveTrip(selection: TripSelection, name = "Saved crossing", assessment?: TripAssessment) {
    const id = tripId(selection);
    const trip: SavedTrip = {id,name,selection,status:"saved",savedAt:new Date().toISOString(),...(assessment ? {assessment} : {})};
    edit(current => ({...current,trips:upsert(current.trips,{...trip,status:current.trips.find(item=>item.id===id)?.status ?? trip.status})}));
    return id;
  }
  function setTripStatus(id: string, status: TripStatus) {
    edit(current => ({...current,trips:current.trips.map(trip=>trip.id===id ? {...trip,status} : trip)}));
  }
  function removeTrip(id: string) {
    edit(current => ({...current,trips:current.trips.filter(trip=>trip.id!==id)}));
  }
  function saveVehicle(name: string, vehicle: VehicleProfile) {
    const id = `${vehicle}|${name.trim().toLowerCase()}`;
    edit(current => ({...current,garage:upsert(current.garage,{id,name:name.trim(),vehicle})}));
    return id;
  }
  function removeVehicle(id: string) { edit(current => ({...current,garage:current.garage.filter(item=>item.id!==id)})); }
  function setDefaultVehicle(vehicle: VehicleProfile) { setPreferences({vehicle}); }
  function saveAlert(alert: ProfileAlert) { edit(current => ({...current,alerts:upsert(current.alerts,alert)})); }
  function cancelAlert(id: string) {
    edit(current => ({...current,alerts:current.alerts.map(alert=>alert.id===id ? {...alert,status:"cancelled",consent:false} : alert)}));
  }
  function recordChange(change: ProfileChange) { edit(current => ({...current,changes:upsert(current.changes,change)})); }
  function clearGuest() {
    const blank = emptyProfile();
    guestRef.current = blank;
    setGuest(blank);
    try { window.localStorage.removeItem(storageKey); window.localStorage.removeItem(storageKey+".class"); setStorageAvailable(true); }
    catch { setStorageAvailable(false); }
  }
  async function login(provider: "email" | "google") {
    setError(null);
    if (!configured || (provider === "google" && !google)) { setError("This sign-in provider is unavailable."); return; }
    try { await signIn(provider); }
    catch { setError("Sign-in could not be started. Please retry."); }
  }
  function logout() {
    resetAccount(null);
    signOut();
  }
  function acceptImport() {
    if (!owner.current || !ready.current) return;
    const snapshot = guestRef.current;
    edit(current => importGuest(current,snapshot));
    setImportDismissed(true);
  }
  const profile = session ? data : guest;
  return { ...profile, data:profile, guest, session, configured, googleConfigured:google, status, error,
    storageAvailable, signedIn:!!session, importAvailable:!!session && !importDismissed && hasGuestData(guest),
    setPreferences, saveTrip, setTripStatus, removeTrip, saveVehicle, removeVehicle, setDefaultVehicle, saveAlert, cancelAlert,
    recordChange, clearGuest, signIn:login, signOut:logout, acceptImport, declineImport:()=>setImportDismissed(true), retrySync:refresh };
}

