import { describe, expect, it } from "vitest";
import { canPlan, initialSlot } from "@passshift/shared/driver";
import type { Head } from "./api";
import { horizonDates } from "./history";
import { chooseLiveDay, chooseLiveSlot, hasUpcomingWindow } from "./liveSelection";

function liveHead(date: string, options: { stale?: boolean } = {}) {
  return {
    windowDate: date,
    isStale: !!options.stale,
    windows: [0, 1, 2, 3].map(slot => ({
      slot, mode: "LIVE", windowDate: date, id: ["0530-0830", "0830-1130", "1130-1430", "1430-1730"][slot]
    }))
  } as unknown as Head;
}

const atIst = (date: string, time: string) => Date.parse(date + "T" + time + ":00+05:30");

function resolve(
  heads: (Head | null | undefined)[],
  requested: { day: number; slot?: number; autoDay: boolean },
  now: number
) {
  const choice = chooseLiveDay(heads, requested.day, requested.autoDay, now);
  const slot = choice.head
    ? chooseLiveSlot(choice.head, choice.substituted ? undefined : requested.slot, requested.autoDay, now)
    : 0;
  return { ...choice, slot };
}

describe("live day and slot resolution", () => {
  const dates = ["2026-12-19", "2026-12-20", "2026-12-21"];
  const evening = atIst("2026-12-19", "18:10");

  it("selects tomorrow when today's dated forecast is missing", () => {
    const heads = [null, liveHead(dates[1]!), liveHead(dates[2]!)];
    const choice = resolve(heads, { day: 0, autoDay: true }, evening);
    expect(choice).toMatchObject({ day: 1, head: heads[1], slot: 0, substituted: true });
    expect(choice.head?.windowDate).toBe("2026-12-20");
  });

  it("skips an elapsed today for the earliest verified upcoming day", () => {
    const heads = [liveHead(dates[0]!), liveHead(dates[1]!), liveHead(dates[2]!)];
    const now = atIst("2026-12-19", "18:10");
    expect(canPlan(heads[0]!.windows[3]!, now)).toBe(false);
    const choice = resolve(heads, { day: 0, autoDay: true }, now);
    expect(choice).toMatchObject({ day: 1, head: heads[1], slot: 0, substituted: true });
  });

  it("keeps today and picks the first upcoming slot when today is still plannable", () => {
    const heads = [liveHead(dates[0]!), liveHead(dates[1]!), liveHead(dates[2]!)];
    const now = atIst("2026-12-19", "09:30");
    const choice = resolve(heads, { day: 0, autoDay: true }, now);
    expect(choice).toMatchObject({ day: 0, head: heads[0], slot: 2, substituted: false });
    expect(initialSlot(heads[0]!.windows, now)).toBe(2);
  });

  it("keeps a still-upcoming stored preference slot on a valid day", () => {
    const heads = [liveHead(dates[0]!), liveHead(dates[1]!), liveHead(dates[2]!)];
    const now = atIst("2026-12-19", "06:30");
    const choice = resolve(heads, { day: 0, slot: 2, autoDay: true }, now);
    expect(choice).toMatchObject({ day: 0, slot: 2, substituted: false });
  });

  it("repairs an elapsed implicit preference slot to an upcoming one", () => {
    const heads = [liveHead(dates[0]!), liveHead(dates[1]!), liveHead(dates[2]!)];
    const now = atIst("2026-12-19", "09:30");
    const choice = resolve(heads, { day: 0, slot: 0, autoDay: true }, now);
    expect(choice).toMatchObject({ day: 0, slot: 2, substituted: false });
  });

  it("reports unavailable when every day is missing without fabricating a head", () => {
    const heads = [null, null, null];
    const choice = resolve(heads, { day: 0, autoDay: true }, evening);
    expect(choice).toEqual({ day: 0, head: null, slot: 0, substituted: false });
    expect(hasUpcomingWindow(null, evening)).toBe(false);
  });

  it("does not substitute another date for an explicit unavailable day", () => {
    const heads = [liveHead(dates[0]!), null, liveHead(dates[2]!)];
    const choice = resolve(heads, { day: 1, slot: 1, autoDay: false }, evening);
    expect(choice).toEqual({ day: 1, head: null, slot: 0, substituted: false });
  });

  it("preserves an explicit elapsed date and slot for REVIEW", () => {
    const heads = [liveHead(dates[0]!), liveHead(dates[1]!), liveHead(dates[2]!)];
    const now = atIst("2026-12-19", "15:30");
    expect(canPlan(heads[0]!.windows[2]!, now)).toBe(false);
    const choice = resolve(heads, { day: 0, slot: 2, autoDay: false }, now);
    expect(choice).toEqual({ day: 0, head: heads[0], slot: 2, substituted: false });
  });

  it("keeps a stale last-known-good head with upcoming windows for STALE_LKG", () => {
    const heads = [liveHead(dates[0]!, { stale: true }), liveHead(dates[1]!), liveHead(dates[2]!)];
    const now = atIst("2026-12-19", "06:30");
    const choice = resolve(heads, { day: 0, slot: 0, autoDay: true }, now);
    expect(choice).toMatchObject({ day: 0, head: heads[0], slot: 1, substituted: false });
    expect(choice.head?.isStale).toBe(true);
  });

  it("moves past a stale day only when none of its windows remain upcoming", () => {
    const heads = [liveHead(dates[0]!, { stale: true }), liveHead(dates[1]!), liveHead(dates[2]!)];
    const earlier = atIst("2026-12-19", "06:30");
    expect(hasUpcomingWindow(heads[0], earlier)).toBe(true);
    const late = atIst("2026-12-19", "18:10");
    expect(hasUpcomingWindow(heads[0], late)).toBe(false);
    expect(resolve(heads, { day: 0, autoDay: true }, late)).toMatchObject({ day: 1, substituted: true });
  });

  it("rolls over at IST midnight and keeps the same upcoming forecast date", () => {
    const before = Date.parse("2026-12-19T18:29:59Z");
    const after = Date.parse("2026-12-19T18:30:00Z");
    expect(horizonDates(before)).toEqual(["2026-12-19", "2026-12-20", "2026-12-21"]);
    expect(horizonDates(after)).toEqual(["2026-12-20", "2026-12-21", "2026-12-22"]);
    const beforeHeads = [liveHead("2026-12-19"), liveHead("2026-12-20"), liveHead("2026-12-21")];
    const afterHeads = [liveHead("2026-12-20"), liveHead("2026-12-21"), liveHead("2026-12-22")];
    const earlier = resolve(beforeHeads, { day: 0, autoDay: true }, before);
    const later = resolve(afterHeads, { day: 0, autoDay: true }, after);
    expect(earlier).toMatchObject({ day: 1, slot: 0 });
    expect(later).toMatchObject({ day: 0, slot: 0 });
    expect(earlier.head?.windowDate).toBe(later.head?.windowDate);
    expect(earlier.head?.windowDate).toBe("2026-12-20");
  });

  it("resolves a missing today with an old implicit slot to tomorrow's first upcoming slot", () => {
    const heads = [null, liveHead("2026-12-20"), liveHead("2026-12-21")];
    const choice = resolve(heads, { day: 0, slot: 3, autoDay: true }, evening);
    expect(choice).toMatchObject({ day: 1, head: heads[1], slot: 0, substituted: true });
  });
});
