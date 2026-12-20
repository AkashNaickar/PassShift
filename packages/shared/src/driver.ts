import type { CorridorDiff } from "./diff";
import { evaluateCorridorForVehicle, type VehicleProfile } from "./traveler";
import { evaluateRules } from "./decision";
import { displaySignalReason } from "./badges";

export const windows = [
  { id:"0530-0830", name:"Early morning", time:"05:30–08:30" },
  { id:"0830-1130", name:"Late morning", time:"08:30–11:30" },
  { id:"1130-1430", name:"Midday", time:"11:30–14:30" },
  { id:"1430-1730", name:"Afternoon", time:"14:30–17:30" }
] as const;
export const names = ["Manali","Solang Nallah","South Portal","North Portal","Sissu"] as const;
const hindi = ["मनाली","सोलंग नाला","दक्षिणी पोर्टल","उत्तरी पोर्टल","सिस्सू"];
export type Lang = "en" | "hi";
const round = (value: number) => Number(value.toFixed(2));
export const signed = (value: number) => (value > 0 ? "+" : "") + value.toFixed(2);
const severity = { GO: 0, CAUTION: 1, HOLD: 2 };

type Timed = Pick<CorridorDiff,"mode"|"windowDate"|"slot">;

// IST is UTC+05:30 year round. Intervals include the start and exclude the end.
function bounds(d:Timed) {
  return (windows[d.slot]?.time ?? "").split("–").map(t=>Date.parse(d.windowDate+"T"+t+":00+05:30"));
}
export function nextBoundary(list:Timed[],now:number) {
  return list.filter(d=>d.mode==="LIVE").flatMap(bounds).sort((a,b)=>a-b).find(t=>t>now);
}
export function windowPhase(d:Timed, now:number) {
  if (d.mode !== "LIVE") return "REPLAY";
  if (!Number.isFinite(now)) return "UNKNOWN";
  const [from,to] = bounds(d);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return "UNKNOWN";
  return now < from! ? "UPCOMING" : now < to! ? "STARTED" : "ENDED";
}

export function canPlan(d:Timed,now:number,stale=false) {
  const phase=windowPhase(d,now);
  return !stale && (phase==="REPLAY" || phase==="UPCOMING");
}

export function initialSlot(list:Timed[],now:number) {
  return (list.find(d=>canPlan(d,now)) ?? list.find(d=>windowPhase(d,now)==="STARTED") ??
    list.at(-1))?.slot ?? 0;
}

export function revisionPath(d: CorridorDiff) {
  // Largest cumulative movement at a single checkpoint, in cm. A reversal still counts.
  const totals = d.checkpoints.map((_, i) => d.comparisonRuns.slice(1)
    .reduce((total, r, j) => total + Math.abs(r.checkpoints[i]!.snowfallCm -
      d.comparisonRuns[j]!.checkpoints[i]!.snowfallCm), 0));
  const volatility = Math.max(...totals);
  const index = totals.indexOf(volatility);
  const series = d.comparisonRuns.map(r=>r.checkpoints[index]!.snowfallCm);
  return { total:round(volatility), index, series, net:round(series.at(-1)! - series[0]!) };
}

export const rankWindow = (d:CorridorDiff) => revisionPath(d).total;

function rank(list: CorridorDiff[], now: number, history:boolean) {
  const score = (d:CorridorDiff) => round(d.metrics.maxPortalSnowfallCm + (history ? rankWindow(d) : 0));
  return list.filter(d => d.signal !== "HOLD" && canPlan(d,now))
    .sort((a,b) => severity[a.signal] - severity[b.signal] ||
      score(a) - score(b) ||
      a.slot - b.slot)[0]?.slot;
}

export function recommended(list: CorridorDiff[], now: number, stale = false) {
  if (stale || list.some(d=>d.comparisonRuns.length < 2)) return undefined;
  return rank(list,now,true);
}

// Both views use the same absolute thresholds, vehicle, eligible slots and tie-break.
// Only the latest-only simulation omits revision triggers and the path length.
export function compareChoices(list:CorridorDiff[], vehicle:VehicleProfile, now:number, stale=false) {
  const first = list[0];
  if (stale || !first || list.length !== windows.length || first.comparisonRuns.length < 2 ||
    list.some((d,i)=>d.slot !== i || d.mode !== first.mode || d.windowDate !== first.windowDate ||
      d.runTimeUtc !== first.runTimeUtc || d.comparisonRuns.length !== first.comparisonRuns.length ||
      d.comparisonRuns.some((r,j)=>r.runTimeUtc !== first.comparisonRuns[j]!.runTimeUtc))) return undefined;
  const latest = list.map(d=>{
    const metrics = {...d.metrics,maxSnowfallDeltaCm:0,tempDeltaC:0};
    const {signal,reason} = evaluateRules(metrics);
    const base = {...d,metrics,signal,reason};
    return {...base,...evaluateCorridorForVehicle(base,vehicle)};
  });
  const full = list.map(d=>({...d,...evaluateCorridorForVehicle(d,vehicle)}));
  const single = rank(latest,now,false);
  const history = rank(full,now,true);
  return {single,history,latest,full,agrees:single===history};
}

type Leg = Pick<CorridorDiff, "slot" | "mode" | "windowDate" | "runTimeUtc" | "signal" | "reason" | "metrics">;

function calendarDay(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const day = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === date ? day : NaN;
}

export function tripReturn(out: Leg, back: Leg) {
  if (out.mode !== back.mode || out.runTimeUtc !== back.runTimeUtc) return false;
  if (out.windowDate === back.windowDate) return back.slot > out.slot;
  if (out.mode !== "LIVE") return false;
  const days = (calendarDay(back.windowDate) - calendarDay(out.windowDate)) / 86400000;
  return days === 1 || days === 2;
}

export function tripGapHours(out: Timed, back: Timed) {
  const end = bounds(out)[1];
  const start = bounds(back)[0];
  return Number.isFinite(end) && Number.isFinite(start) ? (start! - end!) / 3600000 : NaN;
}

export function tripReturnTrap(out: Leg, back: Leg) {
  if (!tripReturn(out, back)) throw new Error("Select a later return on the same day or a LIVE return one or two days later");
  const gap = round(back.metrics.maxSnowfallDeltaCm - out.metrics.maxSnowfallDeltaCm);
  if (out.signal === "HOLD") return { warning:false, text:"Outbound is already on hold. Reconsider both legs." };
  if (back.signal === "HOLD" || gap >= 2) return { warning:true,
    text: (back.signal === "HOLD" ? "The return forecast is HOLD." :
      "The return snow revision is " + gap.toFixed(2) + " cm worse than outbound.") +
      " You could be stranded on the Sissu side. Reconsider this round trip." };
  const low = back.metrics.minPortalTempC;
  const afternoonCold = back.slot === 3 && low <= -2 && out.metrics.minPortalTempC > -2;
  if (out.signal === "GO" && back.signal === "CAUTION" && afternoonCold) {
    return { warning:true, text:"The forecast portal low falls from " + out.metrics.minPortalTempC.toFixed(1) +
      "°C to " + low.toFixed(1) + "°C for the 14:30–17:30 IST return. Check the local cutoff and allow time to return earlier." };
  }
  return { warning:false, text:"No return trap detected in these runs. Check official restrictions for both legs." };
}

export function returnTrap(out: Leg, back: Leg) {
  if (back.slot <= out.slot || out.mode !== back.mode || out.windowDate !== back.windowDate ||
    out.runTimeUtc !== back.runTimeUtc) throw new Error("Select a later return on the same day");
  return tripReturnTrap(out, back);
}

export function readiness(d: CorridorDiff) {
  const peak = d.checkpoints.reduce((a,b)=>a.gustKmh >= b.gustKmh ? a : b);
  const gust = peak.gustKmh;
  const portal = d.checkpoints[2]!.tempC <= d.checkpoints[3]!.tempC ? 2 : 3;
  const coldest = d.checkpoints.reduce((a,b)=>a.tempC <= b.tempC ? a : b);
  const ice = d.metrics.minPortalTempC <= 0;
  const snow = d.metrics.maxPortalSnowfallCm > 0;
  const hold = d.signal === "HOLD";
  return {
    gust, ice, portal:names[portal], low:coldest.tempC, coldest:names[d.checkpoints.indexOf(coldest)],
    two: hold ? "Delay the crossing." : snow || ice ?
      "Check vehicle restrictions and tyre suitability before departure." :
      "Check tyres and road access before departure.",
    four: hold ? "Delay even with four-wheel drive or chains." :
      "Confirm permitted vehicles and chain requirements with local police.",
    warning: ice ? "Portal air at or below freezing. Pavement temperature and ice are unknown." : "",
    wind: "Peak gust " + gust.toFixed(1) + " km/h at " + names[d.checkpoints.indexOf(peak)] + "."
  };
}

export function comparison(d: CorridorDiff) {
  const runs = d.comparisonRuns;
  let strongest = -1;
  let label = "First forecast saved. Waiting for a comparison.";
  if (runs.length === 1) return label;
  for (let i=0; i<names.length; i++) {
    const series = runs.map(r=>r.checkpoints[i]!.snowfallCm);
    const range = round(Math.max(...series) - Math.min(...series));
    if (range > strongest) {
      strongest = range;
      const net = d.checkpoints[i]!.snowfallChangeCm!;
      const reversal = range > Math.abs(net);
      label = reversal
        ? names[i] + " " + series.map(v=>v.toFixed(2)).join(" → ") + " cm (" + signed(net) + " cm)"
        : names[i] + " " + signed(net) + " cm over " + (runs.length - 1) +
          (runs.length === 2 ? " revision" : " revisions");
    }
    for (let h=0; h<3; h++) {
      const values = runs.map(r=>r.checkpoints[i]!.hours[h]!.snow);
      const range = round(Math.max(...values) - Math.min(...values));
      if (values.length === 3 && values[0] === values[2] && range > 0 && range >= strongest) {
        strongest = range;
        label = names[i] + " " + hourRange(d.slot,h) + " · " + values.map(v=>v.toFixed(2)).join(" → ") + " cm";
      }
    }
  }
  return strongest > 0 ? label : runs.length + " runs · Snowfall unchanged at all five checkpoints.";
}

export function hourRange(slot:number, hour:number) {
  const time = (n:number) => String(5 + slot*3 + n).padStart(2,"0") + ":30";
  return time(hour) + "–" + time(hour+1);
}

export function worstCheckpointIndex(d: CorridorDiff) {
  const worst = d.checkpoints.reduce((a,b) => b.snowfallCm > a.snowfallCm ||
    (b.snowfallCm === a.snowfallCm && b.tempC < a.tempC) ? b : a);
  return d.checkpoints.indexOf(worst);
}

export function buildDriverBrief(d: CorridorDiff, lang: Lang, vehicle?:VehicleProfile) {
  const verdictForTrip = vehicle ? evaluateCorridorForVehicle(d,vehicle) : d;
  const time = windows[d.slot]!.time.replace("–",lang==="hi" ? " से " : " to ");
  const index = worstCheckpointIndex(d);
  const worst = d.checkpoints[index]!;
  const low = Math.min(...d.checkpoints.map(p=>p.tempC));
  const delta = worst.snowfallChangeCm;
  const amount = Math.abs(delta ?? 0);
  if (lang === "hi") {
    const verdict = { GO:"कोई चेतावनी नहीं", CAUTION:"सावधानी बरतें", HOLD:"यात्रा रोकें" }[verdictForTrip.signal];
    const change = delta === null ? "पहला अनुमान है" : !delta ? "बदलाव नहीं" :
      amount + " सेंटीमीटर " + (delta > 0 ? "अधिक" : "कम");
    return (d.mode === "LIVE" ? "" : "पुराना अनुमान। ") + "मनाली से सिस्सू। " + time + " बजे। " +
      (vehicle === "2WD" ? "टू व्हील ड्राइव के लिए " : vehicle ? "फोर व्हील ड्राइव के लिए " : "") + verdict +
      "। " + hindi[index] + " पर " + worst.snowfallCm + " सेंटीमीटर बर्फ का अनुमान, " + change +
      "। न्यूनतम तापमान " + (low < 0 ? "माइनस " : "") + Math.abs(low) +
      " डिग्री। निकलने से पहले बी आर ओ और पुलिस की सलाह जाँचें।";
  }
  const change = delta === null ? "first forecast" : !delta ? "unchanged" :
    (delta > 0 ? "up " : "down ") + amount + " centimetres";
  return (d.mode === "LIVE" ? "" : "Historical replay. ") + "Manali to Sissu. " + time + ". " +
    (vehicle === "2WD" ? "Two wheel drive. " : vehicle ? "Four wheel drive. " : "") +
    { GO:"No planning alert", CAUTION:"Use caution", HOLD:"Hold your trip" }[verdictForTrip.signal] +
    ". " + names[index] + " expects " + worst.snowfallCm + " centimetres of snow, " + change +
    ". Corridor low, " + (low < 0 ? "minus " : "") + Math.abs(low) +
    " degrees Celsius. Check B R O and police advisories before departure.";
}

export function shareText(d: CorridorDiff, stale: boolean, vehicle?: VehicleProfile, now=Date.now()) {
  if (!canPlan(d,now,stale)) return "PassShift · " + (stale ? "STALE" : "Window unavailable") +
    " · No travel recommendation. Refresh the forecast.";
  return ["PassShift · Manali → Sissu · " + (d.mode === "LIVE" ? "Live forecast" : "Historical replay"),
    d.windowDate + " · " + windows[d.slot]!.time + " IST · " + d.signal,
    ...(vehicle ? [(vehicle === "2WD" ? "2WD" : "4×4") + " planning guidance · " + displaySignalReason(d), d.verdictText] : []),
    ...d.checkpoints.map((p,i) => names[i] + " " + p.snowfallCm.toFixed(2) + " cm" +
      (p.snowfallChangeCm === null ? "" : " (" + signed(p.snowfallChangeCm) + " cm)")),
    "Model run " + d.runTimeUtc, "Check official restrictions https://hplahaulspiti.nic.in/road-status/"].join("\n");
}
