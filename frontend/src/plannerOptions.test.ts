import { describe, expect, it } from "vitest";
import { computeSuite, replayTimes } from "@passshift/shared";
import { returnTrap, tripReturnTrap } from "@passshift/shared/driver";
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
    expect(planPairs(clear,now,false,0,1).recommended).toBeUndefined();
  });
  it("uses travel estimates only for a requested stay and never treats the entire gap as free time",()=>{
    expect(planPairs(clear,now,false,0,1,2).pairs).toHaveLength(3);
    expect(planPairs(clear,now,false,0,1,2.5).recommended?.gap).toBe(6);
    expect(planPairs(clear,now,false,0,3,4).recommended).toBeUndefined();
    expect(planPairs(clear,now,false,0,1,0).recommended).toBeUndefined();
  });
  it("excludes HOLD and stale windows",()=>{
    const legs = clear.map((leg,i)=>({...leg,signal:i===0 ? "HOLD" as const : leg.signal}));
    expect(planPairs(legs,now,false,0,0).pairs.every(p=>p.out.slot!==0)).toBe(true);
    expect(planPairs(clear,now,true,0,0).available).toEqual([]);
    expect(planPairs(clear,now,true,0,0).recommended).toBeUndefined();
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
    expect(result.recommended).toBeUndefined();
  });
  it("omits recommended when leg timestamps differ",()=>{
    const back = {...clear[1]!,runTimeUtc:frames[1]!.runTimeUtc};
    expect(planPairs([clear[0]!,back],now,false,0,0).recommended).toBeUndefined();
  });
  it("omits recommended when no LIVE departure remains in the future",()=>{
    const live = clear.map(leg=>({...leg,mode:"LIVE" as const,windowDate:"2026-12-20"}));
    const afterLastStart = Date.parse("2026-12-20T14:30:00+05:30");
    expect(planPairs(live,afterLastStart,false,0,0).recommended).toBeUndefined();
  });
  it("prefers a nonzero gap for equal all-GO single-run plans",()=>{
    const single = clear.slice(0,3).map(leg=>({...leg,comparisonRuns:[leg.comparisonRuns.at(-1)!]}));
    const result = planPairs(single,now,false,0,0);
    expect(result.recommended).toMatchObject({out:{slot:0},back:{slot:2},gap:3,cautions:0});
    expect(result.recommended?.swing).toBeUndefined();
  });
  it("prefers a GO pair over a pair with a CAUTION leg",()=>{
    const single = clear.slice(0,3).map((leg,i)=>({
      ...leg,
      comparisonRuns:[leg.comparisonRuns.at(-1)!],
      signal:i===0 ? "CAUTION" as const : leg.signal
    }));
    const result = planPairs(single,now,false,0,0);
    expect(result.recommended).toMatchObject({out:{slot:1},back:{slot:2},gap:0,cautions:0});
  });
});

const liveNow = Date.parse("2026-12-20T00:00:00+05:30");
const run = clear[0]!.runTimeUtc;
const otherRun = frames.find(frame=>frame.runTimeUtc!==run)!.runTimeUtc;
const addDays = (date:string, days:number) =>
  new Date(Date.parse(date+"T00:00:00Z")+days*86400000).toISOString().slice(0,10);

function liveLegs(date:string, mode:"LIVE"|"REPLAY" = "LIVE") {
  return clear.map(leg=>({...leg,mode,windowDate:date,runTimeUtc:run}));
}
function liveLeg(date:string, slot:number, mode:"LIVE"|"REPLAY" = "LIVE") {
  return liveLegs(date, mode)[slot]!;
}
function singleRun(legs:ReturnType<typeof liveLegs>) {
  return legs.map(leg=>({...leg,comparisonRuns:[leg.comparisonRuns.at(-1)!]}));
}

describe("overnight trip planning",()=>{
  it("plans an overnight LIVE return using the actual IST gap",()=>{
    const out = liveLeg("2026-12-20",3);
    const back = liveLeg("2026-12-21",0);
    const result = planPairs([out],liveNow,false,0,0,undefined,[back]);
    expect(result.pairs).toHaveLength(1);
    expect(result.pairs[0]).toMatchObject({
      out:{windowDate:"2026-12-20",slot:3},
      back:{windowDate:"2026-12-21",slot:0},
      gap:12
    });
    expect(result.earliest?.gap).toBe(12);
    expect(result.recommended?.gap).toBe(12);
  });
  it("allows the same slot on the next LIVE day but not on the same day",()=>{
    const out = liveLeg("2026-12-20",2);
    const back = liveLeg("2026-12-21",2);
    expect(planPairs([out],liveNow,false,0,0,undefined,[back]).pairs[0]?.gap).toBe(21);
    expect(planPairs([out],liveNow,false,0,0,undefined,[out]).pairs).toEqual([]);
  });
  it("supports one or two LIVE calendar days across a year boundary",()=>{
    const out = liveLeg("2026-12-31",3);
    const day1 = liveLeg("2027-01-01",0);
    const day2 = liveLeg("2027-01-02",0);
    const day3 = liveLeg("2027-01-03",0);
    const nowYear = Date.parse("2026-12-31T00:00:00+05:30");
    const result = planPairs([out],nowYear,false,0,0,undefined,[day1,day2,day3]);
    expect(result.pairs.map(pair=>pair.back.windowDate)).toEqual(["2027-01-01","2027-01-02"]);
    expect(result.pairs.map(pair=>pair.gap)).toEqual([12,36]);
    expect(result.earliest?.back.windowDate).toBe("2027-01-01");
  });
  it("ranks return dates then slots on time ties",()=>{
    const out = singleRun([liveLeg("2026-12-20",3)])[0]!;
    const returns = singleRun([
      liveLeg("2026-12-21",1),
      liveLeg("2026-12-22",0),
      liveLeg("2026-12-21",0)
    ]);
    const result = planPairs([out],liveNow,false,0,0,undefined,returns);
    expect(result.earliest?.back).toMatchObject({windowDate:"2026-12-21",slot:0});
    expect(result.recommended?.back).toMatchObject({windowDate:"2026-12-21",slot:0});
  });
  it("applies gap and stay constraints to overnight gaps",()=>{
    const out = liveLeg("2026-12-20",3);
    const back = liveLeg("2026-12-21",0);
    expect(planPairs([out],liveNow,false,12,0,undefined,[back]).pairs).toHaveLength(1);
    expect(planPairs([out],liveNow,false,13,0,undefined,[back]).pairs).toEqual([]);
    expect(planPairs([out],liveNow,false,0,4,8,[back]).pairs).toHaveLength(1);
    expect(planPairs([out],liveNow,false,0,4,8.5,[back]).pairs).toEqual([]);
    expect(planPairs([out],liveNow,false,0,1,undefined,[back]).pairs).toEqual([]);
  });
  it("excludes stale trip planning and stale returns",()=>{
    const out = liveLeg("2026-12-20",3);
    const back = liveLeg("2026-12-21",0);
    expect(planPairs([out],liveNow,true,0,0,undefined,[back]).available).toEqual([]);
    expect(planPairs([out],liveNow,true,0,0,undefined,[back]).recommended).toBeUndefined();
    const past = liveLeg("2026-12-19",0);
    expect(planPairs([out],liveNow,false,0,0,undefined,[past]).pairs).toEqual([]);
  });
  it("excludes HOLD returns and HOLD outbounds",()=>{
    const out = liveLeg("2026-12-20",3);
    const heldBack = {...liveLeg("2026-12-21",0),signal:"HOLD" as const};
    expect(planPairs([out],liveNow,false,0,0,undefined,[heldBack]).pairs).toEqual([]);
    const heldOut = {...out,signal:"HOLD" as const};
    expect(planPairs([heldOut],liveNow,false,0,0,undefined,[liveLeg("2026-12-21",0)]).pairs).toEqual([]);
  });
  it("excludes incompatible modes, runs, slots and dates",()=>{
    const out = liveLeg("2026-12-20",3);
    const earlierSameDay = liveLeg("2026-12-20",2);
    const replayNextDay = liveLeg("2026-12-21",0,"REPLAY");
    const otherRunBack = {...liveLeg("2026-12-21",0),runTimeUtc:otherRun};
    const tooLate = liveLeg("2026-12-23",0);
    expect(planPairs([out],liveNow,false,0,0,undefined,
      [earlierSameDay,replayNextDay,otherRunBack,tooLate]).pairs).toEqual([]);
    expect(()=>tripReturnTrap(out,otherRunBack)).toThrow();
    expect(()=>tripReturnTrap(out,earlierSameDay)).toThrow();
    expect(()=>returnTrap(out,liveLeg("2026-12-21",0))).toThrow();
  });
  it("keeps replay planning to later same-day returns",()=>{
    const out = clear[0]!;
    const sameDay = clear[1]!;
    expect(planPairs([out],now,false,0,0,undefined,[sameDay]).pairs[0]).toMatchObject({gap:0});
    const nextDay = {...clear[1]!,windowDate:addDays(out.windowDate,1)};
    expect(planPairs([out],now,false,0,0,undefined,[nextDay]).pairs).toEqual([]);
    expect(()=>tripReturnTrap(out,nextDay)).toThrow();
  });
  it("keeps overnight returns to the same forecast run",()=>{
    const out = liveLeg("2026-12-20",3);
    const matching = liveLeg("2026-12-21",0);
    const otherRunBack = {...liveLeg("2026-12-21",1),runTimeUtc:otherRun};
    const result = planPairs([out],liveNow,false,0,0,undefined,[matching,otherRunBack]);
    expect(result.pairs).toHaveLength(1);
    expect(result.pairs[0]?.back).toMatchObject({slot:0,runTimeUtc:run});
  });
  it("detects overnight return traps with the shared risk checks",()=>{
    const out = liveLeg("2026-12-20",3);
    const risky = {...liveLeg("2026-12-21",0),signal:"CAUTION" as const,
      metrics:{...clear[0]!.metrics,maxSnowfallDeltaCm:2}};
    const result = planPairs([out],liveNow,false,0,0,undefined,[risky]);
    expect(result.pairs[0]?.trap).toBe(true);
    expect(result.recommended).toBeUndefined();
    expect(tripReturnTrap(out,risky)).toMatchObject({warning:true});
    const coldOut = liveLeg("2026-12-20",0);
    const coldBack = {...liveLeg("2026-12-21",3),signal:"CAUTION" as const,
      metrics:{...clear[3]!.metrics,minPortalTempC:-3}};
    expect(tripReturnTrap(coldOut,coldBack)).toMatchObject({warning:true});
    expect(tripReturnTrap(coldOut,coldBack).text).toContain("-3.0°C");
  });
});
