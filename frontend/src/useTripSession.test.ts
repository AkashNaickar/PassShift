import { describe, expect, it } from "vitest";
import { initialTrip } from "./useTripSession";
import type { TripSelection } from "./tripContext";

const now = Date.parse("2026-12-19T20:00:00Z");
const saved:TripSelection = {mode:"LIVE",date:"2026-12-21",slot:1,vehicle:"4X4",direction:"SISSU_TO_MANALI",returnDate:"2026-12-21",returnSlot:3};

describe("initial trip selection",()=>{
  it("starts on the current IST live day without forcing an outbound slot",()=>{
    expect(initialTrip("",{},now)).toEqual({selection:{mode:"LIVE",date:"2026-12-20",vehicle:"2WD",direction:"MANALI_TO_SISSU"},notice:"",autoDay:true});
  });

  it("restores the full local selection on reload",()=>{
    expect(initialTrip("",{selection:saved},now).selection).toEqual(saved);
  });

  it("treats stored preferences as implicit defaults that may resolve an unavailable day",()=>{
    const stalePreference:TripSelection = {...saved,date:"2026-12-18",slot:2};
    const restored=initialTrip("",{selection:stalePreference},now);
    expect(restored.selection).toEqual(stalePreference);
    expect(restored.autoDay).toBe(true);
  });

  it("opens an explicitly requested historical scenario",()=>{
    const restored=initialTrip("?mode=WHIPSAW",{},now);
    expect(restored.selection).toMatchObject({mode:"WHIPSAW",date:"2026-12-10"});
    expect(restored.autoDay).toBe(false);
  });

  it("keeps an explicit live mode link eligible for the current day horizon",()=>{
    const restored=initialTrip("?mode=LIVE",{},now);
    expect(restored.selection).toMatchObject({mode:"LIVE",date:"2026-12-20"});
    expect(restored.selection.slot).toBeUndefined();
    expect(restored.autoDay).toBe(true);
  });

  it("prioritizes a validated shared plan over device preferences",()=>{
    const link="?mode=LIVE&date=2026-12-20&slot=0&vehicle=2WD&direction=MANALI_TO_SISSU&returnDate=2026-12-20&returnSlot=2";
    const restored=initialTrip(link,{selection:saved},now);
    expect(restored.selection).toEqual({mode:"LIVE",date:"2026-12-20",slot:0,vehicle:"2WD",direction:"MANALI_TO_SISSU",returnDate:"2026-12-20",returnSlot:2});
    expect(restored.notice).toBe("");
    expect(restored.autoDay).toBe(false);
  });

  it("preserves an explicit shared live link for an unavailable date",()=>{
    const link="?mode=LIVE&date=2026-12-19&slot=1&vehicle=2WD&direction=MANALI_TO_SISSU";
    const restored=initialTrip(link,{},now);
    expect(restored.selection).toMatchObject({mode:"LIVE",date:"2026-12-19",slot:1});
    expect(restored.autoDay).toBe(false);
  });

  it("reports a malformed or ambiguous link and uses today's live defaults",()=>{
    const restored=initialTrip("?mode=LIVE&mode=REPLAY&date=2026-02-30&slot=99",{},now);
    expect(restored.selection).toMatchObject({mode:"LIVE",date:"2026-12-20"});
    expect(restored.selection.slot).toBeUndefined();
    expect(restored.notice).toMatch(/could not be restored/);
    expect(restored.autoDay).toBe(true);
  });

  it("rolls the default live date at IST midnight",()=>{
    const before = Date.parse("2026-12-19T18:29:59Z");
    const after = Date.parse("2026-12-19T18:30:00Z");
    expect(initialTrip("",{},before).selection.date).toBe("2026-12-19");
    expect(initialTrip("",{},after).selection.date).toBe("2026-12-20");
  });
});
