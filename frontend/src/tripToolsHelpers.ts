import { windows } from "@passshift/shared/driver";
import type { Signal } from "@passshift/shared";
import { journey } from "./journey";
import { tripParams as params, type TripSelection } from "./tripContext";
import type { Head } from "./api";

const dateValid = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date;
const slotValid = (slot: string) => /^[0-3]$/.test(slot);

/** Inputs are independently validated, including a complete, chronological return leg. */
export function parseTripParams(query: URLSearchParams): TripSelection | undefined {
  if (query.getAll("v").length > 1 || (query.has("v") && query.get("v") !== "1")) return;
  if (params.some(key => query.getAll(key).length > 1)) return;
  const mode = query.get("mode"), date = query.get("date"), slot = query.get("slot");
  const vehicle = query.get("vehicle"), direction = query.get("direction");
  const returnDate = query.get("returnDate"), returnSlot = query.get("returnSlot");
  if (mode !== "LIVE" && mode !== "REPLAY" && mode !== "WHIPSAW") return;
  if (!date || !dateValid(date) || slot === null || !slotValid(slot)) return;
  if (vehicle !== "2WD" && vehicle !== "4X4") return;
  if (direction !== "MANALI_TO_SISSU" && direction !== "SISSU_TO_MANALI") return;
  const base = {mode,date,slot:Number(slot),vehicle,direction} as const;
  if (returnDate === null && returnSlot === null) return base;
  if (!returnDate || !returnSlot || !dateValid(returnDate) || !slotValid(returnSlot) ||
    returnDate < date || (returnDate === date && Number(returnSlot) <= Number(slot))) return;
  return {...base,returnDate,returnSlot:Number(returnSlot)};
}

export function tripQuery(selection: TripSelection) {
  const query = new URLSearchParams({v:"1"});
  for (const key of params) {
    const value = selection[key];
    if (value !== undefined) query.set(key,String(value));
  }
  return parseTripParams(query) ? query : undefined;
}

export function tripLink(selection: TripSelection, base: string) {
  const query = tripQuery(selection);
  if (!query) return;
  const url = new URL(base);
  url.search = query.toString();
  url.hash = "";
  return url.toString();
}

const calendarTime = (date: string, time: string) =>
  new Date(date + "T" + time + ":00+05:30").toISOString().replace(/[-:]/g,"").replace(/\.\d{3}/,"");

export function calendarTrip(selection: TripSelection, now = Date.now()) {
  if (selection.mode !== "LIVE" || !tripQuery(selection)) return;
  const route = journey(selection.direction);
  const stamp = new Date(now).toISOString().replace(/[-:]/g,"").replace(/\.\d{3}/,"");
  const legs = [{date:selection.date,slot:selection.slot,label:"Outbound",route:route.outbound}];
  if (selection.returnDate && selection.returnSlot !== undefined)
    legs.push({date:selection.returnDate,slot:selection.returnSlot,label:"Return",route:route.inbound});
  const events = legs.flatMap(leg => {
    const [start,end] = windows[leg.slot]!.time.split("–") as [string,string];
    return ["BEGIN:VEVENT",
      "UID:" + [leg.date,leg.slot,selection.direction,leg.label].join("-") + "@passshift",
      "DTSTAMP:" + stamp,
      "DTSTART:" + calendarTime(leg.date,start),
      "DTEND:" + calendarTime(leg.date,end),
      "SUMMARY:PassShift " + leg.label + " · " + leg.route,
      "STATUS:TENTATIVE",
      "DESCRIPTION:Recheck PassShift and official road advisories before departure.",
      "END:VEVENT"];
  });
  return ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//PassShift//Trip Planner//EN",
    "CALSCALE:GREGORIAN",...events,"END:VCALENDAR",""].join("\r\n");
}

export interface LegSnapshot {
  signal: Signal;
  snow: number;
  low: number;
  run: string;
}

export function legSnapshot(head: Head | null | undefined, date: string, slot: number): LegSnapshot | undefined {
  const leg = head?.windows[slot];
  if (!leg || head?.isStale || leg.windowDate !== date) return;
  return {signal:leg.signal,snow:leg.metrics.maxPortalSnowfallCm,
    low:leg.metrics.minPortalTempC,run:leg.runTimeUtc};
}

export function changeText(previous: LegSnapshot | undefined, current: LegSnapshot | undefined) {
  if (!current) return "Fresh forecast unavailable for comparison.";
  if (!previous) return "First visit for this window.";
  const parts = [];
  if (previous.signal !== current.signal) parts.push(previous.signal + " → " + current.signal);
  if (previous.snow !== current.snow) parts.push(previous.snow.toFixed(2) + " → " + current.snow.toFixed(2) + " cm snow");
  if (previous.low !== current.low) parts.push(previous.low.toFixed(1) + " → " + current.low.toFixed(1) + "°C low");
  return parts.length ? parts.join(" · ") : previous.run === current.run ? "Same forecast run as your last visit." : "Forecast updated; these readings and verdict are unchanged.";
}


