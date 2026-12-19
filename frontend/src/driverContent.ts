import { buildDriverBrief, canPlan, names, signed, windows, type Lang } from "@passshift/shared/driver";
import { evaluateCorridorForVehicle, type VehicleProfile } from "@passshift/shared/traveler";
import type { Head } from "./api";
import { journeyBrief, type Journey } from "./journey";
import type { TripSelection } from "./tripContext";

const hindiPlaces = ["मनाली", "सोलंग नाला", "दक्षिणी पोर्टल", "उत्तरी पोर्टल", "सिस्सू"];
const hindiSignal = {GO:"कोई चेतावनी नहीं", CAUTION:"सावधानी बरतें", HOLD:"यात्रा रोकें"};
export const roadStatus = "https://hplahaulspiti.nic.in/road-status/";

export function routeLabel(trip: Journey, lang: Lang, inbound = false) {
  const indices = inbound ? [...trip.order].reverse() : trip.order;
  const places = lang === "hi" ? hindiPlaces : names;
  return places[indices[0]!] + " → " + places[indices.at(-1)!];
}

export function driverContent(head: Head, base: Head["windows"][number], trip: Journey, vehicle: VehicleProfile,
  lang: Lang, selection?: TripSelection, returnHead?: Head | null, now = Date.now()) {
  const hi = lang === "hi";
  const selected = {...base,...evaluateCorridorForVehicle(base,vehicle)};
  const hasReturn = !!selection?.returnDate && selection.returnSlot !== undefined;
  const signal = hi ? hindiSignal[selected.signal] : selected.signal;
  const route = routeLabel(trip,lang);
  const canonicalScript = buildDriverBrief(base,lang,vehicle);
  const script = trip.reversed ? canonicalScript.replace(hi ? "मनाली से सिस्सू" : "Manali to Sissu",
    hi ? "सिस्सू से मनाली" : "Sissu to Manali") : canonicalScript;
  const outboundMatches = !selection || (selection.date === head.windowDate && selection.slot === base.slot &&
    selection.mode === head.mode && selection.vehicle === vehicle);
  const available = outboundMatches && canPlan(base,now,head.isStale);
  let returnLine = "";
  if (hasReturn) {
    const date = selection.returnDate!;
    const slot = selection.returnSlot!;
    const leg = returnHead?.windows[slot];
    const valid = leg && returnHead?.mode === head.mode && leg.windowDate === date && canPlan(leg,now,returnHead.isStale);
    const verdict = valid ? evaluateCorridorForVehicle(leg,vehicle).signal : undefined;
    returnLine = [hi ? "वापसी" : "Return",routeLabel(trip,lang,true),date,windows[slot]!.time + (hi ? " भारतीय समय" : " IST"),
      verdict ? hi ? hindiSignal[verdict] : verdict : hi ? "पूर्वानुमान अप्रमाणित" : "Forecast unverified"].join(" · ");
  }
  const datedScript = script + (hasReturn ? " " + returnLine + "." : "");
  const localizedShare = hi ? ["PassShift · " + route + " · " + (base.mode === "LIVE" ? "लाइव पूर्वानुमान" : "ऐतिहासिक पूर्वानुमान"),
    base.windowDate + " · " + windows[base.slot]!.time + " भारतीय समय · " + signal,
    vehicle === "2WD" ? "टू व्हील ड्राइव" : "फोर व्हील ड्राइव", script,
    ...trip.order.map(i => {
      const point = base.checkpoints[i]!;
      return hindiPlaces[i] + " " + point.snowfallCm.toFixed(2) + " सेंटीमीटर" +
        (point.snowfallChangeCm === null ? "" : " (" + signed(point.snowfallChangeCm) + " सेंटीमीटर)");
    }), "मॉडल समय " + base.runTimeUtc, "आधिकारिक प्रतिबंध देखें " + roadStatus].join("\n") :
    journeyBrief(selected,trip,vehicle);
  const share = [localizedShare,returnLine,(hi ? "प्रकाशित " : "Published ") + head.publishedAtUtc,
    hi ? "सड़क पर प्रवेश की पुष्टि नहीं हुई है।" : "Road access unverified."].filter(Boolean).join("\n");
  return { available, share: available ? share : "", script: available ? datedScript : "", canonicalScript, route, signal,
    audioSupported: available && !trip.reversed && !hasReturn && head.mode !== "LIVE" };
}
