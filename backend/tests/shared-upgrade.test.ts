import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalJson, CHECKPOINTS, computeLiveHorizon, computeSuite, digestWeb,
  formatThresholdMargin, isoTime, istDate, normalize, REPLAY_TIMES, RULES_VERSION, thresholdMargins } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";
import { digest, sealWindow } from "../src/lib/evidence";

describe("canonical decision digests", () => {
  it("preserves legacy JSON ordering, UTF-8 characters and array order", async () => {
    const input = {é:"धुंधी ☃", z:[1, {b:2, a:3}], A:0, 10:"ten", 2:"two"};
    expect(canonicalJson(input)).toBe('{"2":"two","10":"ten","A":0,"z":[1,{"a":3,"b":2}],"é":"धुंधी ☃"}');
    expect(await digestWeb(input, webcrypto.subtle)).toBe(digest(input));
    expect(() => canonicalJson({unused:undefined})).toThrow("Invalid evidence");
  });

  it("reproduces a complete decision seal via Web Crypto", async () => {
    const {decisionDigest, inputDigest, windowId, sources, ...window} = sealWindow(computeSuite("REPLAY",
      {raw:replayRaw(3), runTimeUtc:REPLAY_TIMES[2]}, REPLAY_TIMES.slice(0, 2).map((runTimeUtc, i) =>
        ({runTimeUtc, raw:replayRaw((i + 1) as 1 | 2)}))));
    expect(window.rulesVersion).toBe(RULES_VERSION);
    expect(await digestWeb({windowId, sources, runs:window.comparisonRuns}, webcrypto.subtle)).toBe(inputDigest);
    expect(await digestWeb({inputDigest, window}, webcrypto.subtle)).toBe(decisionDigest);
  });
});

describe("weather horizon diagnostics", () => {
  const runTimeUtc = "2026-12-31T00:00:00Z";
  const raw = CHECKPOINTS.map((p, i) => ({
    latitude:i === 2 ? CHECKPOINTS[3].lat : p.lat,
    longitude:i === 2 ? CHECKPOINTS[3].lon : p.lon,
    elevation:i === 3 ? p.elevation + 20 : p.elevation - 20, utc_offset_seconds:0,
    hourly_units:{time:"iso8601", snowfall:"cm", temperature_2m:"°C", wind_gusts_10m:"km/h"},
    hourly:{
      time:Array.from({length:90}, (_, h) => isoTime(Date.parse(runTimeUtc) + h * 3_600_000).slice(0,16)),
      snowfall:Array(90).fill(0) as (number | null)[], temperature_2m:Array(90).fill(2), wind_gusts_10m:Array(90).fill(10)
    }
  }));
  it("takes three adjacent IST crossing dates from one hourly response across the year boundary", () => {
    expect(istDate(Date.parse("2026-12-30T18:30:00Z"))).toBe("2026-12-31");
    const horizon = computeLiveHorizon({raw, runTimeUtc}, [], "2026-12-31");
    expect(horizon.map(({windowDate, suite}) => [windowDate, suite?.windows.length])).toEqual([
      ["2026-12-31",4], ["2027-01-01",4], ["2027-01-02",4]
    ]);
    expect(horizon[0]?.suite?.rulesVersion).toBe(RULES_VERSION);
  });

  it("detects missing dates independently and keeps exact-cell peers and signed elevation differences", () => {
    const incomplete = structuredClone(raw);
    incomplete[0]!.hourly.snowfall[49] = null;
    const days = computeLiveHorizon({raw:incomplete, runTimeUtc}, [], "2026-12-31");
    expect(days.map(day => Boolean(day.suite))).toEqual([true,true,false]);
    const [, , south, north] = normalize(raw, "LIVE", runTimeUtc).checkpoints;
    expect(south.modelGrid).toMatchObject({roadMinusGridM:20, sharedWith:["north"]});
    expect(north.modelGrid).toMatchObject({roadMinusGridM:-20, sharedWith:["south"]});
  });
});

it("reports true distances for conjunctive and inclusive vehicle cutoffs", () => {
  const metrics = {maxPortalSnowfallCm:1, minPortalTempC:0.1, maxSnowfallDeltaCm:0, tempDeltaC:0};
  const close = thresholdMargins(metrics, "2WD");
  expect(close.find(m => m.code === "2WD_COLD")?.conditions[0])
    .toMatchObject({clearance:0.1, cutoff:0, operator:"<=", reached:false});
  expect(formatThresholdMargin(close.find(m => m.code === "2WD_COLD")!)).toContain("0.1°C to portal air ≤ 0°C");
  const at = thresholdMargins({...metrics, minPortalTempC:-2}, "2WD");
  expect(at.find(m => m.code === "2WD_COLD_SNOW")).toMatchObject({active:false, conditions:[
    {clearance:0.5, reached:false}, {clearance:0, reached:true}
  ]});
});
