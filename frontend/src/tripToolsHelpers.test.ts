import { describe, expect, it } from "vitest";
import { calendarTrip, parseTripParams, tripLink } from "./tripToolsHelpers";
import { emptyProfile, parseProfile, readGuest, writeGuest } from "./profileStore";
import { initialTrip } from "./useTripSession";
import type { TripSelection } from "./tripContext";

const overnight: TripSelection = {
  mode: "LIVE", date: "2026-12-20", slot: 1, vehicle: "4X4",
  direction: "MANALI_TO_SISSU", returnDate: "2026-12-21", returnSlot: 0
};
const now = Date.parse("2026-12-19T20:00:00Z");

describe("overnight return persistence", () => {
  it("round-trips a following-day return with slot 0 through share links", () => {
    const link = tripLink(overnight, "https://example.test/passshift/?token=secret#private")!;
    const url = new URL(link);
    expect(url.searchParams.get("returnDate")).toBe("2026-12-21");
    expect(url.searchParams.get("returnSlot")).toBe("0");
    expect(parseTripParams(url.searchParams)).toEqual(overnight);
    const restored = initialTrip(url.search, {}, now);
    expect(restored.selection).toEqual(overnight);
    expect(restored.notice).toBe("");
  });

  it("exports the following-day slot 0 return to the calendar", () => {
    const calendar = calendarTrip(overnight, now)!;
    expect(calendar).toContain("DTSTART:20261221T000000Z\r\nDTEND:20261221T030000Z");
    expect(calendar.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  });

  it("retains a following-day return with slot 0 when a trip is saved", () => {
    const saved = {
      id: "trip-overnight", name: "Overnight", selection: overnight,
      status: "saved" as const, savedAt: "2026-12-19T20:00:00Z"
    };
    const profile = { ...emptyProfile(), preferences: { selection: overnight }, trips: [saved] };
    expect(parseProfile(JSON.parse(JSON.stringify(profile)))).toEqual(profile);
    let raw = "";
    const storage = {
      setItem: (_key: string, value: string) => { raw = value; },
      getItem: () => raw
    };
    expect(writeGuest(storage, profile)).toBe(true);
    expect(readGuest(storage)).toEqual(profile);
  });
});
