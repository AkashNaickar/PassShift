import { describe, expect, it } from "vitest";
import { initialTrip } from "./useTripSession";
import type { TripSelection } from "./tripContext";

const now = Date.parse("2026-12-19T20:00:00Z");
const saved:TripSelection = {mode:"LIVE",date:"2026-12-21",slot:1,vehicle:"4X4",direction:"SISSU_TO_MANALI",returnDate:"2026-12-21",returnSlot:3};

describe("initial trip selection",()=>{
  it("starts on the current IST live day without forcing an outbound slot",()=>{
    expect(initialTrip("",{},now)).toEqual({selection:{mode:"LIVE",date:"2026-12-20",vehicle:"2WD",direction:"MANALI_TO_SISSU"},notice:""});
  });

  it("restores the full local selection on reload",()=>{
    expect(initialTrip("",{selection:saved},now).selection).toEqual(saved);
  });

  it("opens an explicitly requested historical scenario",()=>{
    expect(initialTrip("?mode=WHIPSAW",{},now).selection).toMatchObject({mode:"WHIPSAW",date:"2026-12-10"});
  });

  it("prioritizes a validated shared plan over device preferences",()=>{
    const link="?mode=LIVE&date=2026-12-20&slot=0&vehicle=2WD&direction=MANALI_TO_SISSU&returnDate=2026-12-20&returnSlot=2";
    const restored=initialTrip(link,{selection:saved},now);
    expect(restored.selection).toEqual({mode:"LIVE",date:"2026-12-20",slot:0,vehicle:"2WD",direction:"MANALI_TO_SISSU",returnDate:"2026-12-20",returnSlot:2});
    expect(restored.notice).toBe("");
  });

  it("reports a malformed or ambiguous link and uses today's live defaults",()=>{
    const restored=initialTrip("?mode=LIVE&mode=REPLAY&date=2026-02-30&slot=99",{},now);
    expect(restored.selection).toMatchObject({mode:"LIVE",date:"2026-12-20"});
    expect(restored.selection.slot).toBeUndefined();
    expect(restored.notice).toMatch(/could not be restored/);
  });
});
