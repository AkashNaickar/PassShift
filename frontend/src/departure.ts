import { names, revisionPath, canPlan, compareChoices, recommended, tripReturnTrap, windows } from "@passshift/shared/driver";
import { evaluateCorridorForVehicle, type VehicleProfile } from "@passshift/shared/traveler";
import type { WindowDecision } from "./api";

export type DayForecast = {windows:WindowDecision[];isStale:boolean};
export type ReturnPlan = {day:DayForecast | null;date:string;slot:number};

function assessed(leg:WindowDecision,vehicle:VehicleProfile) {
  return {...leg,...evaluateCorridorForVehicle(leg,vehicle)};
}

const calendarDate = (date:string) => /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date+"T00:00:00Z")) &&
  new Date(date+"T00:00:00Z").toISOString().slice(0,10)===date;
const daysBetween = (from:string,to:string) =>
  (Date.parse(to+"T00:00:00Z")-Date.parse(from+"T00:00:00Z"))/86400000;

export function departurePlan(day:DayForecast,slot:number,vehicle:VehicleProfile,now:number,back?:ReturnPlan) {
  if (!Number.isFinite(now) || day.isStale || !compareChoices(day.windows,vehicle,now)) return null;
  const legs=day.windows.map(w=>assessed(w,vehicle));
  const current=legs[slot];
  if (!current || !canPlan(current,now)) return null;
  const inbound=back?.day?.windows[back.slot];
  const validReturn=back && back.day && inbound && inbound.windowDate===back.date &&
    inbound.slot===back.slot && inbound.mode===current.mode && inbound.runTimeUtc===current.runTimeUtc &&
    canPlan(inbound,now,back.day.isStale) && compareChoices(back.day.windows,vehicle,now);
  const home=validReturn && inbound ? assessed(inbound,vehicle) : undefined;
  function conflict(out:WindowDecision) {
    if (!back) return undefined;
    if (!calendarDate(out.windowDate) || !calendarDate(back.date))
      return "We can’t confirm the return date. Check your outbound and return dates before leaving.";
    if (!home) return "We can’t confirm the return forecast. Check your return time before leaving.";
    if (!calendarDate(home.windowDate))
      return "We can’t confirm the return date. Check your outbound and return dates before leaving.";
    const days=daysBetween(out.windowDate,home.windowDate);
    if (days<0 || (days===0 && home.slot<=out.slot))
      return "Your return must start after your outbound crossing.";
    if (days>0) {
      if (out.mode!==home.mode)
        return "We can’t confirm the return forecast from a different forecast run. Choose times from the same run.";
      if (out.mode!=="LIVE" || home.mode!=="LIVE")
        return "Overnight return planning is only available for LIVE forecasts. Choose a same-day return or a LIVE forecast.";
      if (out.runTimeUtc!==home.runTimeUtc)
        return "We can’t confirm the return forecast from a different forecast run. Choose times from the same run.";
      if (days!==1 && days!==2)
        return "Overnight return planning supports a return one or two days later. Choose a supported return date.";
    }
    if (home.signal==="HOLD") return "The weather looks worse on the way back. Choose a different return time.";
    if (tripReturnTrap(out,home).warning)
      return "Conditions could worsen on the way back. Review your return before leaving.";
    return undefined;
  }
  // Only suggest later GO windows that preserve the chosen return.
  const candidates=legs.filter(w=>w.slot>slot && w.signal==="GO" && !conflict(w));
  const next=current.signal==="GO" ? undefined : recommended(candidates,now);
  const alternative=next===undefined ? undefined : legs[next];
  const other=assessed(day.windows[slot]!,vehicle==="2WD"?"4X4":"2WD");
  return {current,alternative,home,returnWarning:conflict(current),otherSignal:other.signal,
    delayHours:alternative ? (alternative.slot-slot)*3 : undefined};
}

export type DeparturePlan=NonNullable<ReturnType<typeof departurePlan>>;

export function timeUntil(leg:WindowDecision,now:number) {
  if (leg.mode!=="LIVE") return undefined;
  const start=Date.parse(leg.windowDate+"T"+windows[leg.slot]!.time.slice(0,5)+":00+05:30");
  const minutes=Math.ceil((start-now)/60000);
  if (!Number.isFinite(minutes) || minutes<=0) return undefined;
  const hours=Math.floor(minutes/60);
  return [hours && hours+"h",minutes%60 && minutes%60+"m"].filter(Boolean).join(" ");
}

export function weatherAdvice(leg:WindowDecision,adjusted:boolean) {
  const snow=leg.metrics.maxPortalSnowfallCm;
  const low=leg.metrics.minPortalTempC;
  const portal=leg.checkpoints[2]!.snowfallCm>=leg.checkpoints[3]!.snowfallCm?"South Portal":"North Portal";
  if (leg.signal==="HOLD") {
    if (leg.reason==="VOLATILE FLIP") return "Wait. The snow forecast rose by "+leg.metrics.maxSnowfallDeltaCm.toFixed(2)+" cm since the previous update.";
    return "Wait. "+portal+" could get "+snow.toFixed(2)+" cm of snow in three hours."+(adjusted?" That’s too much for the 2WD plan.":"");
  }
  if (leg.signal==="CAUTION") {
    if (leg.reason==="SHIFTING") {
      if (leg.evidence?.primaryRule==="TEMP_CHANGE") {
        const delta=leg.metrics.tempDeltaC;
        const i=leg.checkpoints.findIndex(p=>p.tempDeltaC===delta);
        const where=i>=0 ? " at "+names[i] : "";
        return "The forecast"+where+" is now "+Math.abs(delta).toFixed(1)+"°C "+(delta<0?"colder":"warmer")+". Check again before leaving.";
      }
      const path=revisionPath(leg);
      const rises=leg.checkpoints.map(p=>p.snowfallDeltaCm ?? 0);
      const index=leg.evidence?.primaryRule==="SNOW_RISE" ? rises.indexOf(Math.max(...rises)) : path.index;
      const series=leg.comparisonRuns.map(run=>run.checkpoints[index]!.snowfallCm);
      const total=path.total;
      const previous=series.at(-2);
      const latest=series.at(-1);
      if (previous!==undefined && latest!==undefined && previous!==latest) {
        return names[index]+" snow forecast "+(latest>previous?"rose":"fell")+" from "+previous.toFixed(2)+" to "+latest.toFixed(2)+" cm. Check again before leaving.";
      }
      if (total>0) return "Snow estimates varied at "+names[index]+". Check again before leaving.";
    }
    if (low<=0) return "Watch for ice. Air near the tunnel could fall to "+low.toFixed(1)+"°C. Check road conditions first.";
    return "Take extra care. "+portal+" could get "+snow.toFixed(2)+" cm of snow. Check road conditions first.";
  }
  return "The weather looks favorable. Confirm the road is open before you leave.";
}
