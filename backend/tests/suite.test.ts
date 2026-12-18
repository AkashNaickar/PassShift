import { describe, expect, it } from "vitest";
import { buildDriverBrief, compareChoices, revisionPath, comparison, computeSuite, canPlan, initialSlot, nextBoundary, windowPhase, hourRange, rankWindow, readiness,
  recommended, replayTimes, returnTrap, shareText, signalReason, type CorridorDiff } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";

function scenario(mode: "REPLAY" | "WHIPSAW") {
  const frames = replayTimes(mode).map((runTimeUtc, i) => ({ runTimeUtc, raw: replayRaw((i+1) as 1|2|3,mode) }));
  return computeSuite(mode,frames[2]!,frames.slice(0,2));
}
const flip = scenario("REPLAY");
const whip = scenario("WHIPSAW");
function slot(index: number, signal: CorridorDiff["signal"], rise=0): CorridorDiff {
  const d = flip.windows[index]!;
  return { ...d, signal, metrics: { ...d.metrics, maxSnowfallDeltaCm: rise } };
}

describe("verified forecasts",()=>{
  it("keeps daily and six-hourly runs distinct",()=>{
    expect(whip.comparisonRuns.map(r=>r.checkpoints[2].snowfallCm)).toEqual([5.11,1.68,4.9]);
    expect(whip.reason).toBe("VOLATILE FLIP");
    expect(flip.windows[1]!.comparisonRuns.map(r=>r.checkpoints[3].hours[0].snow)).toEqual([0,1.61,0]);
    expect(comparison(flip.windows[1]!)).toContain("1.61");
    expect(comparison(flip)).toBe("South Portal +4.83 cm over 2 revisions");
    expect(comparison(flip.windows[2]!)).not.toContain("+4.83");
    expect(comparison(whip)).toContain("1.68");
    expect(rankWindow(whip)).toBeGreaterThanOrEqual(6.65);
  });
  it("maps 12 non-overlapping hours and gusts",()=>{
    expect(hourRange(0,0)).toBe("05:30–06:30");
    expect(hourRange(3,2)).toBe("16:30–17:30");
    expect(whip.windows).toHaveLength(4);
    expect(whip.windows.flatMap(w=>w.checkpoints[4]!.hours)).toHaveLength(12);
    expect(readiness(flip).gust).toBeGreaterThan(0);
    expect(flip.checkpoints[4]).toMatchObject({lat:32.4785,lon:77.1255});
  });
  it("distinguishes absolute snowfall, cold, stable and warming",()=>{
    const m = {maxPortalSnowfallCm:1.5,minPortalTempC:0,tempDeltaC:0,maxSnowfallDeltaCm:0};
    const runs = flip.windows[3]!.comparisonRuns;
    expect(signalReason("CAUTION",m,runs)).toBe("SNOW ADVISORY");
    expect(signalReason("CAUTION",{...m,tempDeltaC:3},runs)).toBe("SHIFTING");
    expect(signalReason("GO",m,runs)).toBe("STEADY");
    expect(signalReason("GO",m,[runs.at(-1)!])).toBe("SINGLE RUN");
    const flat = structuredClone(runs);
    flat[1]!.checkpoints.forEach((c,i)=>{ c.snowfallCm=flat[0]!.checkpoints[i]!.snowfallCm; });
    flat[2]!.checkpoints.forEach((c,i)=>{ c.snowfallCm=flat[1]!.checkpoints[i]!.snowfallCm; });
    expect(signalReason("GO",m,flat)).toBe("STEADY");
    expect(signalReason("HOLD",{...m,maxPortalSnowfallCm:5},runs)).toBe("HEAVY PORTAL SNOW");
  });
});

describe("driver decisions",()=>{
  it("filters holds, stale runs and elapsed live slots",()=>{
    const low = slot(2,"GO");
    expect(recommended([slot(0,"HOLD"),low],0)).toBe(2);
    expect(recommended([slot(0,"HOLD")],0)).toBeUndefined();
    expect(recommended([low],0,true)).toBeUndefined();
    expect(recommended([{...low,mode:"LIVE"}],Date.parse("2026-12-10T07:00Z"))).toBeUndefined();
  });
  it("ranks volatility and snow within equal severity",()=>{
    expect(recommended([slot(0,"CAUTION"),slot(2,"CAUTION")],0)).toBe(2);
  });
  it("detects return HOLD or a two-centimetre deterioration, with strict order",()=>{
    expect(returnTrap(slot(0,"GO"),slot(1,"HOLD")).warning).toBe(true);
    expect(returnTrap(slot(0,"CAUTION",1),slot(1,"CAUTION",3)).warning).toBe(true);
    expect(returnTrap(slot(0,"GO",1),slot(1,"CAUTION",2.99)).warning).toBe(false);
    expect(returnTrap(slot(0,"HOLD"),slot(1,"HOLD")).warning).toBe(false);
    expect(()=>returnTrap(slot(2,"GO"),slot(1,"GO"))).toThrow();
  });
  // Captured from diffs/LIVE/suite/2026-12-18T00:00:00Z.json. The 4×4 profile
  // keeps the published verdicts. Keep this regression independent of the next LIVE cycle.
  it("warns for the real 18 Dec midday GO and afternoon SUB-ZERO return", () => {
    const common = { mode:"LIVE" as const, windowDate:"2026-12-18", runTimeUtc:"2026-12-18T00:00:00Z" };
    const dry = { maxPortalSnowfallCm:0, maxSnowfallDeltaCm:0 };
    const out = { ...common, slot:2, signal:"GO" as const, reason:"STABLE" as const,
      metrics:{ ...dry, minPortalTempC:-0.4, tempDeltaC:0.2 } };
    const back = { ...common, slot:3, signal:"CAUTION" as const, reason:"SUB-ZERO" as const,
      metrics:{ ...dry, minPortalTempC:-3.1, tempDeltaC:0.7 } };
    const result = returnTrap(out,back);
    expect(result.warning).toBe(true);
    expect(result.text).toContain("-0.4°C to -3.1°C");
    expect(returnTrap({...out,slot:0},{...back,slot:1}).warning).toBe(false);
    expect(returnTrap(out,{...back,metrics:{...back.metrics,minPortalTempC:-2}}).warning).toBe(true);
    expect(returnTrap(out,{...back,metrics:{...back.metrics,minPortalTempC:-1.99}}).warning).toBe(false);
    expect(returnTrap({...out,signal:"CAUTION"},back).warning).toBe(false);
    expect(returnTrap({...out,signal:"HOLD"},back).warning).toBe(false);
    expect(returnTrap(flip.windows[2]!,flip.windows[3]!).warning).toBe(false);
  });
  it("never treats four wheel drive as a clearance",()=>{
    expect(readiness(flip).four).toContain("Delay");
    expect(readiness(flip).ice).toBe(true);
    expect(readiness(flip).two).toContain("Delay");
  });
  it("speaks the same deterministic numbers in both languages",()=>{
    for(const lang of ["en","hi"] as const) {
      const script=buildDriverBrief(flip,lang);
      expect(script).toContain("4.83");
      expect(script).toContain("5.11");
      expect(script).toContain(lang==="hi"?"बी आर ओ":"B R O");
    }
    expect(shareText(flip,true)).toContain("STALE");
    expect(shareText(flip,false)).toContain("Sissu 0.56 cm");
  });
});

describe("controlled forecast comparison",()=>{
  it.each(["2WD","4X4"] as const)("replays the same checkpoint set for %s", vehicle=>{
    const choices = compareChoices(flip.windows,vehicle,0)!;
    expect(choices).toMatchObject({single:1,history:2,agrees:false});
    expect(choices.latest.map(d=>d.checkpoints)).toEqual(flip.windows.map(d=>d.checkpoints));
    expect(revisionPath(choices.full[1]!)).toMatchObject({index:3,series:[0,1.61,0],total:3.22,net:0});
    expect(choices.full[2]!.metrics.maxPortalSnowfallCm).toBe(0);
    expect(revisionPath(choices.full[2]!).total).toBe(0);
    expect(revisionPath(whip)).toMatchObject({total:6.65,net:-0.21});
  });
  it("reports agreement and preserves earliest tie instead of manufacturing a win",()=>{
    const unchanged = flip.windows.map((d,slot)=>({...flip.windows[2]!,slot,
      comparisonRuns:d.comparisonRuns.map(r=>({...r,checkpoints:flip.windows[2]!.comparisonRuns.at(-1)!.checkpoints}))}));
    expect(compareChoices(unchanged,"4X4",0)).toMatchObject({single:0,history:0,agrees:true});
  });
  it("withholds stale, partial and mismatched comparisons",()=>{
    expect(compareChoices(flip.windows,"2WD",0,true)).toBeUndefined();
    expect(compareChoices(flip.windows.slice(0,3),"2WD",0)).toBeUndefined();
    expect(compareChoices(flip.windows.map(d=>({...d,comparisonRuns:d.comparisonRuns.slice(-1)})),"2WD",0)).toBeUndefined();
    expect(compareChoices([whip.windows[0]!,...flip.windows.slice(1)],"2WD",0)).toBeUndefined();
  });
});

describe("vehicle-specific speech",()=>{
  it.each([["en","Use caution","No planning alert"],["hi","सावधानी","कोई चेतावनी नहीं"]] as const)(
    "uses the stricter rule for dry cold air in %s",(lang,caution,base)=>{
      const d=slot(2,"GO");
      d.metrics.minPortalTempC=-0.4;
      expect(buildDriverBrief(d,lang,"2WD")).toContain(caution);
      expect(buildDriverBrief(d,lang,"4X4")).toContain(base);
      expect(d.signal).toBe("GO");
    });
  it("locates air lows and gusts at the contributing checkpoints",()=>{
    const r=readiness(flip);
    expect(r.low).toBe(Math.min(...flip.checkpoints.map(p=>p.tempC)));
    expect(r.wind).toContain(String(r.gust));
    expect(r.portal).toMatch(/Portal/);
    expect(r.coldest).toBeTruthy();
  });
});

describe("crossing clock in IST",()=>{
  const list=flip.windows.map(d=>({...d,mode:"LIVE" as const}));
  const start=Date.parse("2026-12-10T05:30:00+05:30");
  const step=3*3600000;
  it.each([0,1,2,3])("uses exact, half-open boundaries for slot %i",i=>{
    const d=list[i]!, at=start+i*step;
    expect(windowPhase(d,at-1)).toBe("UPCOMING");
    expect(nextBoundary(list,at-1)).toBe(at);
    expect(windowPhase(d,at)).toBe("STARTED");
    expect(initialSlot(list,at)).toBe(Math.min(i+1,3));
    expect(windowPhase(d,at+step-1)).toBe("STARTED");
    expect(windowPhase(d,at+step)).toBe("ENDED");
    expect(canPlan(d,at)).toBe(false);
    expect(shareText(d,false,"2WD",at)).not.toMatch(/GO|HOLD|CAUTION/);
  });
  it("suppresses Live picks at the last start and across midnight while replay stays available",()=>{
    for(const now of [start+3*step,start+4*step,Date.parse("2026-12-11T00:00+05:30")]){
      expect(compareChoices(list,"2WD",now)).toMatchObject({single:undefined,history:undefined});
      expect(windowPhase(flip,now)).toBe("REPLAY");
      expect(compareChoices(flip.windows,"2WD",now)?.history).toBe(2);
    }
    expect(initialSlot(list,start-1)).toBe(0);
    expect(nextBoundary(list,start+4*step)).toBeUndefined();
    expect(windowPhase({...list[0]!,windowDate:"bad"},start)).toBe("UNKNOWN");
    expect(canPlan(flip,start,true)).toBe(false);
    expect(shareText(flip,true)).not.toContain("HOLD");
  });
});
