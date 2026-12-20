import { describe, expect, it } from "vitest";
import { VEHICLE_PROFILE_IDS, VEHICLE_PROFILES } from "@passshift/shared";
import { entryTrip } from "./entryTrip";

const now = Date.parse("2026-12-20T01:00:00Z");

const modeCases = [
  { input: "live", expected: "LIVE" },
  { input: "flip", expected: "REPLAY" },
  { input: "whipsaw", expected: "WHIPSAW" }
] as const;

const windowCases = [
  { input: "0530", slot: 0 },
  { input: "0830", slot: 1 },
  { input: "1130", slot: 2 },
  { input: "1430", slot: 3 }
] as const;

const compactCases = modeCases.flatMap(mode =>
  windowCases.map(window => ({
    mode: mode.input,
    expectedMode: mode.expected,
    window: window.input,
    slot: window.slot
  }))
);

const classCases = VEHICLE_PROFILE_IDS.flatMap(id => {
  const legacy = VEHICLE_PROFILES[id].legacyProfile;
  return [
    { input: id, preferred: id, legacy },
    { input: id.toLowerCase(), preferred: id, legacy }
  ];
});

const fullReturnCases = [
  {
    name: "live",
    search: "?v=1&mode=LIVE&date=2026-12-20&slot=0&vehicle=2WD&direction=MANALI_TO_SISSU&returnDate=2026-12-20&returnSlot=2",
    selection: {
      mode: "LIVE",
      date: "2026-12-20",
      slot: 0,
      vehicle: "2WD",
      direction: "MANALI_TO_SISSU",
      returnDate: "2026-12-20",
      returnSlot: 2
    }
  },
  {
    name: "whipsaw",
    search: "?v=1&mode=WHIPSAW&date=2026-12-10&slot=1&vehicle=4X4&direction=SISSU_TO_MANALI&returnDate=2026-12-11&returnSlot=3",
    selection: {
      mode: "WHIPSAW",
      date: "2026-12-10",
      slot: 1,
      vehicle: "4X4",
      direction: "SISSU_TO_MANALI",
      returnDate: "2026-12-11",
      returnSlot: 3
    }
  }
] as const;

describe("entryTrip", () => {
  it.each(compactCases)(
    "maps $mode with window $window",
    ({ mode, expectedMode, window, slot }) => {
      const trip = entryTrip("test", {}, `?mode=${mode}&window=${window}&vehicle=2wd`, now);
      expect(trip.selection.mode).toBe(expectedMode);
      expect(trip.selection.slot).toBe(slot);
      expect(trip.selection.vehicle).toBe("2WD");
      expect(trip.autoDay).toBe(false);
      expect(trip.notice).toBe("");
    }
  );

  it.each(classCases)(
    "maps explicit class $input to $legacy and preserves preferred $preferred",
    ({ input, preferred, legacy }) => {
      const trip = entryTrip("test", {}, `?mode=live&vehicle=${input}`, now);
      expect(trip.preferred).toBe(preferred);
      expect(trip.selection.vehicle).toBe(legacy);
      expect(trip.selection.mode).toBe("LIVE");
      expect(trip.notice).toBe("");
    }
  );

  it("reports a malformed window", () => {
    const trip = entryTrip("test", {}, "?mode=live&window=night&vehicle=2wd", now);
    expect(trip.notice).toBe("Unknown crossing window. Review the selected time.");
    expect(trip.selection.slot).toBeUndefined();
  });

  it.each(fullReturnCases)(
    "keeps a full valid $name return-trip URL unchanged",
    ({ search, selection }) => {
      const trip = entryTrip("test", {}, search, now);
      expect(trip.selection).toEqual(selection);
      expect(trip.notice).toBe("");
      expect(trip.autoDay).toBe(false);
    }
  );
});
