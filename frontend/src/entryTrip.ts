import { VEHICLE_PROFILE_IDS, VEHICLE_PROFILES } from "@passshift/shared";
import { windows } from "@passshift/shared/driver";
import { initialTrip } from "./useTripSession";
import type { Preferences } from "./profileStore";
import { savedClass } from "./deviceProfile";

export function entryTrip(key:string,prefs:Preferences,search=location.search,now=Date.now()) {
  const q = new URLSearchParams(search);
  const mode = q.get("mode")?.toUpperCase();
  if (mode && q.getAll("mode").length===1) q.set("mode",mode==="FLIP" ? "REPLAY" : mode);
  const full = ["date","slot","direction","returnSlot","returnDate"].some(k=>q.has(k));
  const raw = q.get("vehicle")?.toUpperCase();
  const requested = VEHICLE_PROFILE_IDS.find(id=>id===raw);
  const legacy = requested ? VEHICLE_PROFILES[requested].legacyProfile : raw;
  const slot = windows.findIndex((w,i)=>[String(i),w.time,w.id,w.id.slice(0,4),w.time.slice(0,5),w.name.toLowerCase()].includes(q.get("window")?.toLowerCase() ?? ""));
  const singleVehicle=q.getAll("vehicle").length===1;
  if (singleVehicle && (legacy==="4X4" || legacy==="2WD")) {
    if (full) q.set("vehicle",legacy);
    else q.delete("vehicle");
  }
  // A short link shouldn't silently inherit a saved replay or a previous return leg.
  if (!full && !mode && (raw || q.has("window"))) q.set("mode","LIVE");
  const trip = initialTrip(q.toString(),prefs,now);
  if (!full && !trip.notice) {
    if (legacy==="4X4" || legacy==="2WD") trip.selection.vehicle=legacy;
    if (slot>=0 && q.getAll("window").length===1) {
      trip.selection.slot=slot;
      delete trip.selection.returnSlot;
      delete trip.selection.returnDate;
      trip.autoDay=false;
    }
  }
  if (!full && q.has("window") && (slot<0 || q.getAll("window").length!==1)) trip.notice="Unknown crossing window. Review the selected time.";
  const preferred = raw ? requested : savedClass(key);
  return {...trip,preferred:preferred && VEHICLE_PROFILES[preferred].legacyProfile===trip.selection.vehicle ? preferred : undefined};
}
