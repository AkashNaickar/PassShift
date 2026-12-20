import { evaluateRules, limits, RULES_VERSION } from "../packages/shared/src/decision";
import { computeCorridorDiff, type Metrics } from "../packages/shared/src/diff";
import { windows } from "../packages/shared/src/driver";
import { normalize } from "../packages/shared/src/forecast";
import { evaluateCorridorForVehicle, type VehicleProfile } from "../packages/shared/src/traveler";
import type { Signal } from "../packages/shared/src/schema";

const profiles: VehicleProfile[] = ["2WD","4X4"];
const rank = {GO:0,CAUTION:1,HOLD:2};
const oneDay = 86400000;
export const dayAt = (offset:number) => new Date(Date.UTC(2026,10,18)+offset*oneDay).toISOString().slice(0,10);
export const cycleDates = Array.from({length:30},(_,i)=>dayAt(i));

function policy(metrics:Metrics, profile:VehicleProfile, offset=0) {
  const shifted = {...limits,flipCm:limits.flipCm+offset,heavyCm:limits.heavyCm+offset,
    combinedSnowCm:limits.combinedSnowCm+offset,riseCm:limits.riseCm+offset,advisoryCm:limits.advisoryCm+offset};
  return evaluateCorridorForVehicle({...evaluateRules(metrics,shifted),metrics,verdictText:""},profile);
}

export function crossingRows(date:string, runs: {time:string; raw:unknown}[]) {
  if (runs.length!==3 || runs.some((r,i)=>Date.parse(r.time)!==Date.parse(date+"T00:00:00Z")-(3-i)*oneDay)) {
    throw new Error("Expected the three preceding 00Z cycles for "+date);
  }
  return windows.flatMap((window,slot)=>{
    // WHIPSAW selects the existing 24-hour comparison cadence, not a hardcoded case.
    const samples = runs.map(r=>normalize(r.raw,"WHIPSAW",r.time,date,slot));
    const series = samples.map((frame,i)=>computeCorridorDiff(frame,samples.slice(0,i)));
    const day=series[2]!;
    // Compare rule explanations, excluding the display-only SINGLE RUN badge.
    const points=day.checkpoints;
    const proxy = (indices:number[]):Metrics=>({
      maxPortalSnowfallCm:Math.max(...indices.map(i=>points[i]!.snowfallCm)),
      minPortalTempC:Math.min(...indices.map(i=>points[i]!.tempC)),
      maxSnowfallDeltaCm:0,tempDeltaC:0
    });
    return profiles.map(profile=>{
      const forecast = evaluateCorridorForVehicle(day,profile);
      const latest = policy({...day.metrics,maxSnowfallDeltaCm:0,tempDeltaC:0},profile);
      const firstHold=series.find(d=>evaluateCorridorForVehicle(d,profile).signal==="HOLD");
      const start=Date.parse(date+"T"+window.time.slice(0,5)+":00+05:30");
      return {date,slot,window:window.id,profile,run:day.runTimeUtc,
        manaliCm:points[0]!.snowfallCm,portalCm:day.metrics.maxPortalSnowfallCm,
        town:policy(proxy([0]),profile).signal,endpoints:policy(proxy([0,4]),profile).signal,
        latest:latest.signal,passshift:forecast.signal,
        reasonChanged:latest.reason!==policy(day.metrics,profile).reason,
        leadHours:firstHold ? (start-Date.parse(firstHold.runTimeUtc))/3600000 : null,
        lower:policy(day.metrics,profile,-.5).signal,higher:policy(day.metrics,profile,.5).signal};
    });
  });
}
export type StudyRow = ReturnType<typeof crossingRows>[number];

export function summarizeStudy(rows:StudyRow[]){
  const dates=new Set(rows.map(r=>r.date));
  const keys=new Set(rows.map(r=>[r.date,r.slot,r.profile].join("|")));
  if (!rows.length || keys.size!==rows.length || rows.length!==dates.size*windows.length*profiles.length) {
    throw new Error("Missing or duplicate date, slot or vehicle");
  }
  const policyKeys = ["town","endpoints","latest","passshift"] as const;
  const counts = policyKeys.map(key=>{
    const count=(signal:Signal)=>rows.filter(r=>r[key]===signal).length;
    return {key,go:count("GO"),caution:count("CAUTION"),hold:count("HOLD"),
      stricter:rows.filter(r=>rank[r.passshift]>rank[r[key]]).length,
      milder:rows.filter(r=>rank[r.passshift]<rank[r[key]]).length,
      goToHold:rows.filter(r=>r[key]==="GO" && r.passshift==="HOLD").length};
  });
  const unique=rows.filter(r=>r.profile==="2WD");
  const restricted=rows.filter(r=>r.passshift!=="GO" && r.slot<windows.length-1);
  const better=restricted.filter(r=>rows.some(other=>other.date===r.date && other.profile===r.profile &&
    other.slot>r.slot && rank[other.passshift]<rank[r.passshift]));
  const lead=rows.flatMap(r=>r.leadHours===null?[]:[r.leadHours]).sort((a,b)=>a-b);
  const mid=Math.floor(lead.length/2);
  return {rulesVersion:RULES_VERSION,days:dates.size,windows:unique.length,evaluations:rows.length,counts,
    dryTownSnowyPortal:unique.filter(r=>r.manaliCm===0 && r.portalCm>=1).length,
    vehicleChanges:unique.filter(r=>rows.some(p=>p.date===r.date && p.slot===r.slot &&
      p.profile==="4X4" && p.passshift!==r.passshift)).length,
    revised:rows.filter(r=>r.latest!==r.passshift).length,
    reasonOnly:rows.filter(r=>r.reasonChanged && r.latest===r.passshift).length,
    eligible:restricted.length,better:better.length,everHeld:lead.length,
    medianLeadHours:lead.length?(lead[mid]!+lead[Math.floor((lead.length-1)/2)]!)/2:null,
    lowerChanged:rows.filter(r=>r.lower!==r.passshift).length,
    higherChanged:rows.filter(r=>r.higher!==r.passshift).length};
}
