import { canPlan, initialSlot } from "@passshift/shared/driver";
import type { WindowDecision } from "./api";

export type LiveWindow = Pick<WindowDecision, "mode" | "windowDate" | "slot">;
export type LiveHead = { windows: LiveWindow[] };

export interface LiveDayChoice<T extends LiveHead> {
  day: number;
  head: T | null;
  substituted: boolean;
}

/** A verified day is usable on the default live path when at least one window has not started. */
export function hasUpcomingWindow(head: LiveHead | null | undefined, now: number) {
  return !!head && head.windows.some(window => canPlan(window, now));
}

/**
 * Implicit live selections (fresh visits, stored preferences, mode switches) resolve to the
 * earliest verified day with an upcoming window. Explicit links and saved trips pass autoDay=false
 * so an unavailable requested date is never replaced.
 */
export function chooseLiveDay<T extends LiveHead>(
  heads: readonly (T | null | undefined)[],
  requestedDay: number,
  autoDay: boolean,
  now: number
): LiveDayChoice<T> {
  const start = Math.max(0, Math.min(heads.length - 1, requestedDay));
  const requested = heads[start] ?? null;
  if (!autoDay || hasUpcomingWindow(requested, now)) {
    return { day: start, head: requested, substituted: false };
  }
  const earliest = heads.findIndex(candidate => hasUpcomingWindow(candidate, now));
  if (earliest >= 0 && earliest !== start) {
    return { day: earliest, head: heads[earliest] ?? null, substituted: true };
  }
  return { day: start, head: requested, substituted: false };
}

/**
 * Auto selections keep a requested slot only while that window is still upcoming; explicitly
 * requested slots (saved trips and shared links) are preserved even after they start so REVIEW
 * can explain the elapsed window.
 */
export function chooseLiveSlot<T extends LiveHead>(
  head: T,
  requestedSlot: number | undefined,
  autoDay: boolean,
  now: number
) {
  const requested = requestedSlot === undefined
    ? undefined
    : head.windows.find(window => window.slot === requestedSlot);
  if (requested && (!autoDay || canPlan(requested, now))) return requested.slot;
  return initialSlot(head.windows, now);
}
