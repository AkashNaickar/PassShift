import { describe, expect, it } from "vitest";
import { calendarTrip, changeText, parseTripParams, tripLink } from "./tripToolsHelpers";
import type { TripSelection } from "./tripContext";

const selection: TripSelection = {mode:"LIVE",date:"2026-12-20",slot:0,vehicle:"2WD",direction:"SISSU_TO_MANALI",
  returnDate:"2026-12-21",returnSlot:1};

describe("trip sharing", () => {
  it("serializes only trip inputs, preserving both legs and direction", () => {
    const link = tripLink(selection,"https://example.test/passshift/?token=secret&email=abc#private")!;
    expect(link).not.toMatch(/token|secret|email|private/);
    expect(new URL(link).searchParams.get("v")).toBe("1");
    expect(parseTripParams(new URL(link).searchParams)).toEqual(selection);
  });

  it.each(["date=2026-02-30","slot=04","mode=other","slot=0&slot=1","returnSlot=7","returnDate=2026-12-19","v=2"])(
    "rejects malformed or impossible input %s", invalid => {
      const params = new URL(tripLink(selection,"https://example.test/")!).searchParams;
      for (const [key,value] of new URLSearchParams(invalid)) {
        if (invalid.includes("&")) params.append(key,value);
        else params.set(key,value);
      }
      expect(parseTripParams(params)).toBeUndefined();
    });

  it("rejects a partial return or a return before the outbound window", () => {
    const params = new URL(tripLink(selection,"https://example.test/")!).searchParams;
    params.delete("returnDate");
    expect(parseTripParams(params)).toBeUndefined();
    params.set("returnDate",selection.date);
    params.set("returnSlot","0");
    expect(parseTripParams(params)).toBeUndefined();
  });
});

describe("calendar", () => {
  it("exports both windows as UTC instants for IST, with no event for replay", () => {
    const calendar = calendarTrip(selection,Date.parse("2026-12-19T10:00Z"))!;
    expect(calendar).toContain("DTSTART:20261220T000000Z\r\nDTEND:20261220T030000Z");
    expect(calendar).toContain("DTSTART:20261221T030000Z\r\nDTEND:20261221T060000Z");
    expect(calendar.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(calendarTrip({...selection,mode:"REPLAY"})).toBeUndefined();
  });
});

describe("change summary", () => {
  it("distinguishes missing data, first visit, same run and changed readings", () => {
    const original = {signal:"GO" as const,snow:.2,low:0,run:"2026-12-19T00:00Z"};
    const next = {signal:"HOLD" as const,snow:2,low:-4,run:"2026-12-19T06:00Z"};
    expect(changeText(undefined,next)).toMatch(/First visit/);
    expect(changeText(original,undefined)).toMatch(/unavailable/);
    expect(changeText(original,original)).toMatch(/Same forecast/);
    expect(changeText(original,next)).toMatch(/GO → HOLD.*0.20 → 2.00 cm.*0.0 → -4.0/);
  });
});

