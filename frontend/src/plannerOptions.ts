import { canPlan, returnTrap, revisionPath } from "@passshift/shared/driver";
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

export function planPairs(legs: WindowDecision[], now: number, stale: boolean, minimumGap: number, minimumStay: number) {
  const usable = eligibleWindows(legs, now, stale);
  const available = usable.flatMap(out => usable.filter(back =>
    back.slot > out.slot && back.windowDate === out.windowDate && back.mode === out.mode && back.runTimeUtc === out.runTimeUtc
  ).map(back => {
    const gap = (back.slot - out.slot - 1) * 3;
    const known = out.comparisonRuns.length > 1 && back.comparisonRuns.length > 1;
    return {
      out, back, gap,
      ...(known ? {swing: Math.max(revisionPath(out).total, revisionPath(back).total)} : {}),
      cautions: Number(out.signal === "CAUTION") + Number(back.signal === "CAUTION"),
      trap: returnTrap(out, back).warning
    };
  }));
  // There is no validated corridor travel duration, so a positive usable-stay
  // requirement cannot be verified from the forecast-window gap alone.
  const pairs: Pair[] = minimumStay > 0 ? [] : available.filter(pair => pair.gap >= minimumGap);
  const suitable = pairs.filter(pair => !pair.trap);
  const byTime = (a: Pair, b: Pair) => a.out.slot - b.out.slot || a.back.slot - b.back.slot;
  const byRisk = (a: Pair, b: Pair) => a.cautions - b.cautions ||
    (a.swing ?? Infinity) - (b.swing ?? Infinity) || byTime(a, b);
  const earliest = [...suitable].sort(byTime)[0];
  const steady = suitable.filter(pair => pair.swing !== undefined).sort(byRisk)[0];
  const more = [...suitable].sort((a, b) => b.gap - a.gap || byRisk(a, b))[0];
  return { available, pairs, earliest, steady, more };
}
