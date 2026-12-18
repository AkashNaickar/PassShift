import { describe, expect, it } from "vitest";
import { computeSuite, evaluateRules, partition, REPLAY_TIMES, RULES_VERSION } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";
import { digest, sealSuite, sealWindow, verifyWindow } from "../src/lib/evidence";
import { audioKey } from "../src/lib/audio";

const frames = REPLAY_TIMES.map((runTimeUtc,i)=>({runTimeUtc,raw:replayRaw((i+1) as 1|2|3)}));
const suite = computeSuite("REPLAY",frames[2]!,frames.slice(0,2));
const publication = sealSuite(suite);
const first = publication.windows[0]!;

describe("versioned forecast evidence",()=>{
  it("binds ordered raw sources and the chosen window independently of transport order",()=>{
    expect(first.sources.map(s=>s.runTimeUtc)).toEqual(REPLAY_TIMES);
    expect(first.sources[2]?.key).toBe("snapshots/REPLAY/suite/2026-12-07T00:00:00Z.json");
    expect(first.evidence?.rulesVersion).toBe(RULES_VERSION);
    expect(first.evidence?.support.maxPortalSnowfallCm).toEqual(["south"]);
    expect(first.evidence?.primaryRule).toBe("HEAVY_SNOW");
    expect(first.evidence?.triggers.map(t=>t.code)).toEqual(["HEAVY_SNOW","PORTAL_SNOW"]);
    expect(new Set(publication.windows.map(w=>w.decisionDigest)).size).toBe(4);
    const reversed=Object.fromEntries(Object.entries(first).reverse()) as typeof first;
    expect(verifyWindow(first,reversed)).toBe("MATCH");
    expect(verifyWindow(first,publication.windows[2]!)).toBe("MISMATCH");
    expect(verifyWindow(first,{...first,reason:"VOLATILE FLIP"})).toBe("MISMATCH");
    expect(verifyWindow(suite,suite)).toBe("LEGACY");
  });

  it("detects tampering even if the API and the archive both contain the changed value",()=>{
    const altered=structuredClone(first);
    altered.checkpoints[2]!.hours[0]!.air+=1;
    expect(verifyWindow(altered,altered)).toBe("MISMATCH");
    expect(()=>digest({invalid:NaN})).toThrow();
  });

  it("keeps input identity across policy changes but changes decision identity",()=>{
    const w=suite.windows[0]!;
    const revised=sealWindow({...w,evidence:{...w.evidence,rulesVersion:"next" as typeof RULES_VERSION}});
    expect(revised.inputDigest).toBe(first.inputDigest);
    expect(revised.decisionDigest).not.toBe(first.decisionDigest);
    const inputs=structuredClone(w);
    inputs.comparisonRuns[0]!.checkpoints[0].tempC+=1;
    expect(sealWindow(inputs).inputDigest).not.toBe(first.inputDigest);
  });

  it("gives adjacent rises precedence over absolute snow and includes combined cold",()=>{
    const policy=evaluateRules({...first.metrics,maxSnowfallDeltaCm:3,minPortalTempC:-4});
    expect(policy.reason).toBe("VOLATILE FLIP");
    expect(policy.matches.slice(0,3).map(r=>r.code)).toEqual(["SNOW_JUMP","HEAVY_SNOW","COLD_SNOW"]);
  });

  it("preserves the LIVE key and separates versioned canonical replays from sessions",()=>{
    expect(partition("LIVE")).toBe("CORRIDOR#MANALI_SISSU#SUITE#MODE#LIVE");
    expect(partition("REPLAY")).toContain(RULES_VERSION);
    expect(partition("WHIPSAW")).toContain(RULES_VERSION);
    expect(partition("REPLAY","test")).not.toBe(partition("REPLAY"));
  });

  it("invalidates incompatible speech objects",()=>{
    const key=audioKey(first,"en","first");
    expect(audioKey(first,"en","first")).toBe(key);
    expect(audioKey(first,"hi","first")).not.toBe(key);
    expect(audioKey(first,"en","revised")).not.toBe(key);
    expect(audioKey({...first,decisionDigest:"next"},"en","first")).not.toBe(key);
    expect(audioKey(publication.windows[1]!,"en","first")).not.toBe(key);
  });
});
