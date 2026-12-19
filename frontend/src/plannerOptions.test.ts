import { describe, expect, it } from "vitest";
import { computeSuite, replayTimes } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";
import { eligibleWindows, planPairs } from "./plannerOptions";

const frames = replayTimes("REPLAY").map((runTimeUtc,i)=>({runTimeUtc,raw:replayRaw((i+1) as 1|2|3)}));
const fixtures = computeSuite("REPLAY",frames[2]!,frames.slice(0,2)).windows;
const clear = fixtures.map(leg=>({...leg,signal:"GO" as const,metrics:{...leg.metrics,maxSnowfallDeltaCm:0,minPortalTempC:2}}));
const now = Date.now();

describe("day-trip ranking",()=>{
  it("includes adjacent windows at a zero gap, and applies gap boundaries",()=>{
    const any = planPairs(clear,now,false,0,0);
    expect(any.earliest).toMatchObject({out:{slot:0},back:{slot:1},gap:0});
    expect(any.more).toMatchObject({out:{slot:0},back:{slot:3},gap:6});
    expect(planPairs(clear,now,false,3,0).pairs).toHaveLength(3);
    expect(planPairs(clear,now,false,6,0).pairs).toHaveLength(1);
    expect(planPairs(clear,now,false,7,0).pairs).toHaveLength(0);
  });
  it("does not claim a confirmed usable stay from forecast windows",()=>{
    expect(planPairs(clear,now,false,0,1).pairs).toEqual([]);
  });
  it("excludes HOLD and stale windows",()=>{
    const legs = clear.map((leg,i)=>({...leg,signal:i===0 ? "HOLD" as const : leg.signal}));
    expect(planPairs(legs,now,false,0,0).pairs.every(p=>p.out.slot!==0)).toBe(true);
    expect(planPairs(clear,now,true,0,0).available).toEqual([]);
  });
  it("excludes a LIVE window once its IST start is reached",()=>{
    const live = clear.map(leg=>({...leg,mode:"LIVE" as const,windowDate:"2026-12-20"}));
    const boundary = Date.parse("2026-12-20T08:30:00+05:30");
    expect(eligibleWindows(live,boundary,false).map(leg=>leg.slot)).toEqual([2,3]);
  });
  it("omits the steadiest recommendation for single-run data",()=>{
    const single = clear.map(leg=>({...leg,comparisonRuns:[leg.comparisonRuns.at(-1)!]}));
    const result = planPairs(single,now,false,0,0);
    expect(result.steady).toBeUndefined();
    expect(result.earliest).toBeDefined();
    expect(result.more?.swing).toBeUndefined();
  });
  it("does not recommend a return trap even when both legs avoid HOLD",()=>{
    const out = clear[0]!;
    const back = {...clear[1]!,signal:"CAUTION" as const,metrics:{...clear[1]!.metrics,maxSnowfallDeltaCm:2}};
    const result = planPairs([out,back],now,false,0,0);
    expect(result.pairs[0]?.trap).toBe(true);
    expect(result.earliest).toBeUndefined();
    expect(result.steady).toBeUndefined();
  });
});
