import { describe, expect, it } from "vitest";
import { computeSuite, names, replayTimes, type CorridorDiff } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";
import { driverReason, journey, journeyBrief, stay, surge, takeaway } from "./journey";

const frames = replayTimes("REPLAY").map((runTimeUtc,i)=>({runTimeUtc,raw:replayRaw((i+1) as 1|2|3)}));
const legs = computeSuite("REPLAY",frames[2]!,frames.slice(0,2)).windows;
const early = legs[0]!;
const forward = journey("MANALI_TO_SISSU");
const reverse = journey("SISSU_TO_MANALI");

describe("journey presentation",()=>{
  it("labels legacy GO records from available run history without mutating them",()=>{
    const prior = {...early,signal:"GO" as const,reason:"STABLE"};
    const before = structuredClone(prior);
    expect(driverReason(prior)).toBe("Prior swing");
    expect(prior).toEqual(before);
    const flatRuns = structuredClone(early.comparisonRuns);
    flatRuns.forEach(run=>run.checkpoints.forEach(point=>{point.snowfallCm=0;}));
    expect(driverReason({...early,signal:"GO",reason:"STABLE",comparisonRuns:flatRuns})).toBe("Steady forecast");
    expect(driverReason({...early,signal:"GO",reason:"STABLE",comparisonRuns:[early.comparisonRuns.at(-1)!]})).toBe("First forecast");
    expect(driverReason({...early,signal:"CAUTION",reason:"SUB-ZERO"})).toBe("Sub-zero air");
  });
  it("keeps geographic indices for hourly details and reverses only the display order",()=>{
    expect(reverse.order.map(i=>names[i])).toEqual(["Sissu","North Portal","South Portal","Solang Nallah","Manali"]);
    expect(forward.order.map(i=>names[i])).toEqual(names);
    expect(reverse.inbound).toBe(forward.outbound);
  });
  it.each([forward,reverse])("uses the actual $origin snow in the replay and copied trip",trip=>{
    const start = trip.origin + " shows " + early.checkpoints[trip.start]!.snowfallCm.toFixed(2) + " cm";
    expect(surge(early,trip)).toContain(start);
    const text = journeyBrief(early,trip,"2WD");
    expect(text).toContain(trip.outbound);
    expect(text).toContain(start);
    expect(text).toContain("+4.83 cm");
    expect(text).toContain("Historical replay");
    expect(text.split("\n").slice(4,9).map(line=>line.split(/ \d/)[0])).toEqual(trip.order.map(i=>names[i]));
    if (trip.reversed) expect(text).not.toContain("Manali shows");
  });
  it("counts the time between intervals only",()=>{
    expect(stay(0,3,forward.destination)).toBe("~6 hrs in Sissu");
    expect(stay(1,3,reverse.destination)).toBe("~3 hrs in Manali");
    expect(stay(2,3,reverse.destination)).toBe("No gap in Manali");
  });
});

function leg(slot:number,signal:CorridorDiff["signal"],low:number,rise=0,snow=0) {
  return {...legs[slot]!,signal,metrics:{maxSnowfallDeltaCm:rise,minPortalTempC:low,maxPortalSnowfallCm:snow,tempDeltaC:0}};
}
describe("round-trip guidance",()=>{
  const out = leg(1,"GO",2.9);
  it("explains dry cold without inventing snowfall",()=>{
    const cold = {...leg(3,"CAUTION",-3.1),reason:"SUB-ZERO"};
    expect(driverReason(cold)).toBe("Sub-zero air");
    expect(takeaway(out,cold)).toMatchObject({tone:"trap",text:expect.stringContaining("2.9°C → -3.1°C")});
  });
  it("shows the exact change when only the revision triggers a trap",()=>{
    expect(takeaway(out,leg(2,"CAUTION",3,2))).toMatchObject({tone:"trap",text:expect.stringContaining("0.00 → +2.00 cm")});
  });
  it("reports snow degradation on HOLD",()=>{
    expect(takeaway(out,leg(3,"HOLD",1,0,4)).text).toContain("0.00 → 4.00 cm");
  });
  it("prioritises an outbound hold",()=>expect(takeaway(early,legs[3]!).tone).toBe("hold"));
  it("keeps cold returns distinct from a trap",()=>expect(takeaway(out,leg(3,"CAUTION",-1)).tone).toBe("caution"));
  it("reminds two GO legs to check advisories",()=>{
    expect(takeaway(out,leg(2,"GO",4))).toMatchObject({tone:"clear",text:expect.stringContaining("advisories")});
  });
  it("rejects overlapping or mismatched trips",()=>{
    expect(()=>takeaway(out,out)).toThrow();
    expect(()=>takeaway(out,{...legs[3]!,windowDate:"2026-12-12"})).toThrow();
  });
});
