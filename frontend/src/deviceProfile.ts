import { VEHICLE_PROFILES, VEHICLE_PROFILE_IDS, type VehicleClassId } from "@passshift/shared";
import { guestKey, readGuest, writeGuest } from "./profileStore";
import { authConfigured } from "./accountAuth";

export type Traveler = { name: string; key: string };
type RecordData = Traveler & { salt: string; verifier: string };
const active = "passshift.activeTraveler";
const guest = {name:"Guest",key:guestKey};
const accountKey = (email:string) => "passshift.device.v1." + email.trim().toLowerCase();

export function initialTraveler(): Traveler | null {
  const q = new URLSearchParams(location.search);
  if (q.has("code") || q.has("error")) return guest;
  if (q.get("welcome")==="1") return null;
  const linked = ["mode","tab","window","vehicle","slot","date","direction"].some(k=>q.has(k));
  try {
    if (authConfigured()) {
      const session = JSON.parse(sessionStorage.getItem("passshift.oauth.session") || "null");
      if (session?.expires > Date.now()) return guest;
    } else {
      const id = sessionStorage.getItem(active);
      const user = id && JSON.parse(localStorage.getItem(id) || "null");
      if (user?.key && user.name) return {name:user.name,key:user.key};
    }
    if (localStorage.getItem(active)===guestKey) return guest;
  } catch { /* Guest access remains available with storage blocked. */ }
  return linked ? guest : null;
}

export function clearChoice() {
  try { sessionStorage.removeItem(active); localStorage.removeItem(active); } catch { /* No persistent choice */ }
}

export function enterGuest() {
  clearChoice();
  try { localStorage.setItem(active,guestKey); } catch { /* Memory only */ }
  return guest;
}

export function savedClass(key:string) {
  try { return VEHICLE_PROFILE_IDS.find(id=>id===localStorage.getItem(key+".class")); }
  catch { return undefined; }
}
export function rememberClass(key:string,id:VehicleClassId) {
  try { localStorage.setItem(key+".class",id); } catch { /* Profile hook reports storage availability. */ }
}

// Device profiles separate local itineraries. This is not a cloud credential or an encryption boundary.
export async function openDevice(email:string,password:string,signup?:{name:string;vehicle:VehicleClassId}):Promise<Traveler> {
  const id = accountKey(email);
  const existing:RecordData|null = JSON.parse(localStorage.getItem(id) || "null");
  if (signup && existing) throw new Error("This profile already exists on this device. Sign in instead.");
  const salt = existing?.salt ?? crypto.randomUUID();
  const encoder = new TextEncoder();
  const material = await crypto.subtle.importKey("raw",encoder.encode(password),"PBKDF2",false,["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",iterations:600000,salt:encoder.encode(salt)},material,256);
  const verifier = btoa(String.fromCharCode(...new Uint8Array(bits)));
  let record = existing;
  if (signup) {
    const key = "passshift.traveler." + crypto.randomUUID();
    record = {key,name:signup.name.trim(),salt,verifier};
    const data = readGuest(localStorage,key);
    data.preferences.vehicle = VEHICLE_PROFILES[signup.vehicle].legacyProfile;
    if (!writeGuest(localStorage,data,key)) throw new Error("Device storage unavailable. Continue as Guest.");
    rememberClass(key,signup.vehicle);
    localStorage.setItem(id,JSON.stringify(record));
  }
  if (!record || record.verifier!==verifier) throw new Error("Check your email and password for this device.");
  sessionStorage.setItem(active,id);
  localStorage.removeItem(active);
  return {key:record.key,name:record.name};
}
