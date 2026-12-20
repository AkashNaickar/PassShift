import { canPlan, revisionPath, tripGapHours, tripReturn, tripReturnTrap } from "@passshift/shared/driver";
import type { WindowDecision } from "./api";

export interface Pair {
  out: WindowDecision;
  back: WindowDecision;
  gap: number;
  swing?: number;
  cautions: number;
  trap: boolean;
}

export function eligibleWindows(legs: WindowDecision[], now: number, stale: boolean) {
  return legs.filter(leg => leg.signal !== "HOLD" && canPlan(leg, now, stale));
}

export function planPairs(legs: WindowDecision[], now: number, stale: boolean, minimumGap: number, minimumStay: number, driveHours?: number, returnLegs?: WindowDecision[]) {
  const usable = eligibleWindows(legs, now, stale);
  const returns = returnLegs ? eligibleWindows(returnLegs, now, stale) : usable;
  const available = usable.flatMap(out => returns.filter(back =>
    returnLegs
      ? tripReturn(out, back)
      : back.slot > out.slot && back.windowDate === out.windowDate && back.mode === out.mode && back.runTimeUtc === out.runTimeUtc
  ).map(back => {
    const gap = returnLegs ? tripGapHours(out, back) : (back.slot - out.slot - 1) * 3;
    const known = out.comparisonRuns.length > 1 && back.comparisonRuns.length > 1;
    return {
      out, back, gap,
      ...(known ? {swing: Math.max(revisionPath(out).total, revisionPath(back).total)} : {}),
      cautions: Number(out.signal === "CAUTION") + Number(back.signal === "CAUTION"),
      trap: tripReturnTrap(out, back).warning
    };
  }));
  // Only count the gap outside both forecast windows. Drive time is supplied
  // by the traveller, never inferred from the weather or the tunnel length.
  const requiredGap = minimumStay > 0
    ? driveHours !== undefined && Number.isFinite(driveHours) && driveHours > 0
      ? Math.max(minimumGap, minimumStay + driveHours) : Infinity
    : minimumGap;
  const pairs: Pair[] = available.filter(pair => pair.gap >= requiredGap);
  const suitable = pairs.filter(pair => !pair.trap);
  const byTime = (a: Pair, b: Pair) => a.out.windowDate.localeCompare(b.out.windowDate) ||
    a.out.slot - b.out.slot || a.back.windowDate.localeCompare(b.back.windowDate) ||
    a.back.slot - b.back.slot;
  const byRisk = (a: Pair, b: Pair) => a.cautions - b.cautions ||
    (a.swing ?? Infinity) - (b.swing ?? Infinity) || byTime(a, b);
  const earliest = [...suitable].sort(byTime)[0];
  const steady = suitable.filter(pair => pair.swing !== undefined).sort(byRisk)[0];
  const more = [...suitable].sort((a, b) => b.gap - a.gap || byRisk(a, b))[0];
  const recommended = [...suitable].sort((a,b) =>
    a.cautions-b.cautions || Number(a.gap===0)-Number(b.gap===0) || byRisk(a,b))[0];
  return { available, pairs, earliest, steady, more, recommended };

}
