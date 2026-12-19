import type { VehicleProfile } from "@passshift/shared";
import { evaluateCorridorForVehicle } from "@passshift/shared/traveler";
import type { Head } from "./api";

type Language = "en" | "hi";
export function dayLabel(date:string,index:number,lang:Language) {
  const day = new Date(date+"T00:00:00+05:30");
  const locale = lang==="hi" ? "hi-IN" : "en-IN";
  const options = {timeZone:"Asia/Kolkata"} as const;
  const name=index===0 ? lang==="hi" ? "आज" : "Today" : index===1 ? lang==="hi" ? "कल" : "Tomorrow" :
    new Intl.DateTimeFormat(locale,{...options,weekday:"long"}).format(day);
  return {name,calendar:new Intl.DateTimeFormat(locale,{...options,day:"numeric",month:"short"}).format(day)};
}

export function daySignal(head:Head|null|undefined,vehicle:VehicleProfile) {
  if (!head?.windows.length) return "NONE";
  if (head.isStale) return "STALE";
  const signals=head.windows.map(window=>evaluateCorridorForVehicle(window,vehicle).signal);
  return ["HOLD","CAUTION","GO"].find(signal=>signals.some(current=>current===signal)) ?? "NONE";
}

export function dayRisk(head:Head|null|undefined,vehicle:VehicleProfile,lang:Language) {
  if (!head?.windows.length) return lang==="hi" ? "अनुपलब्ध" : "Unavailable";
  if (head.isStale) return lang==="hi" ? "पुराना पूर्वानुमान" : "Stale forecast";
  const worst = daySignal(head,vehicle);
  return (lang==="hi" ? "दिन का जोखिम: " : "Day risk: ")+worst;
}

export function dayRiskShort(head:Head|null|undefined,vehicle:VehicleProfile,lang:Language) {
  if (!head?.windows.length) return lang==="hi" ? "अनुपलब्ध" : "Unavailable";
  if (head.isStale) return lang==="hi" ? "पुराना" : "Stale";
  return daySignal(head,vehicle);
}

export function phaseLabel(phase:string,lang:Language) {
  if (phase==="STARTED") return lang==="hi" ? "शुरू" : "Started";
  if (phase==="ENDED") return lang==="hi" ? "समाप्त" : "Ended";
  return "";
}
