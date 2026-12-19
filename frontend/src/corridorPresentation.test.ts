import { describe, expect, it } from "vitest";
import { windowPhase } from "@passshift/shared/driver";
import { dayLabel, dayRisk, dayRiskShort, daySignal, phaseLabel } from "./corridorPresentation";

describe("crossing control presentation",()=>{
  it("shows calendar dates and tomorrow separately",()=>{
    expect(dayLabel("2026-12-20",1,"en")).toEqual({name:"Tomorrow",calendar:"20 Dec"});
    expect(dayLabel("2026-12-21",2,"en").name).toBe("Monday");
    expect(dayLabel("2026-12-20",1,"hi").name).toBe("कल");
  });
  it("labels unavailable forecasts without inventing a risk",()=>{
    expect(dayRisk(null,"2WD","en")).toBe("Unavailable");
    expect(dayRisk(undefined,"4X4","hi")).toBe("अनुपलब्ध");
    expect(daySignal(null,"2WD")).toBe("NONE");
  });
  it("keeps stale days distinct from risk verdicts",()=>{
    expect(daySignal({isStale:true,windows:[{}]} as never,"2WD")).toBe("STALE");
    expect(dayRiskShort({isStale:true,windows:[{}]} as never,"2WD","en")).toBe("Stale");
    expect(dayRiskShort(null,"4X4","en")).toBe("Unavailable");
  });
  it("labels window boundaries consistently with the planning rules",()=>{
    const crossing={mode:"LIVE" as const,windowDate:"2026-12-20",slot:0};
    expect(phaseLabel(windowPhase(crossing,Date.parse("2026-12-20T00:00:00Z")),"en")).toBe("Started");
    expect(phaseLabel(windowPhase(crossing,Date.parse("2026-12-20T03:00:00Z")),"en")).toBe("Ended");
  });
});
