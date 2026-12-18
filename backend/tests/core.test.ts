import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  canPublish, CHECKPOINTS, computeCorridorDiff, evaluateSignal, liveRun,
  markStaleLkg, normalize, partition, REPLAY_DATE, REPLAY_TIMES, signalReason, Trigger, windowFor
} from "@passshift/shared";
import { replayRaw, replaySnapshot } from "@passshift/shared/replay";
import manifest from "../../packages/shared/src/fixtures/manifest.json";

const [one, two, three] = [replaySnapshot(1), replaySnapshot(2), replaySnapshot(3)] as const;
const final = computeCorridorDiff(three, [one, two]);

describe("Dec 10, 05:30–08:30 IST crossing", () => {
  it.each(manifest.runs)("preserves the downloaded bytes of $file", ({ file, sha256 }) => {
    const bytes = readFileSync(new URL("../../packages/shared/src/fixtures/" + file, import.meta.url));
    expect(createHash("sha256").update(bytes).digest("hex")).toEqual(sha256);
  });

  it("uses three actual initializations and five places", () => {
    expect([one, two, three].map(s => s.runTimeUtc)).toEqual(REPLAY_TIMES);
    expect(three.windowDate).toBe(REPLAY_DATE);
    expect(CHECKPOINTS.map(c => c.elevation)).toEqual([2050, 2480, 3060, 3071, 3120]);
    expect([one, two, three].map(s => s.checkpoints.map(c => c.snowfallCm))).toEqual([
      [0, 0, 0.28, 1.05, 1.26], [0, 0, 4.27, 2.87, 1.54], [0, 0, 5.11, 2.87, 0.56]
    ]);
  });

  it("separates adjacent deltas from the three-run flip", () => {
    expect(computeCorridorDiff(one).signal).toBe("CAUTION");
    const mid = computeCorridorDiff(two, [one]);
    expect(mid.signal).toBe("HOLD");
    expect(mid.checkpoints[2]?.snowfallDeltaCm).toBe(3.99);
    expect(final.signal).toBe("HOLD");
    expect(mid.reason).toBe("VOLATILE FLIP");
    expect(final.reason).toBe("HEAVY PORTAL SNOW");
    expect(final.metrics.minPortalTempC).toBe(-1.2);
    expect(three.checkpoints[4].grid).not.toEqual(three.checkpoints[3].grid);
    expect(final.checkpoints[0]?.snowfallCm).toBe(0);
    expect(final.checkpoints[2]).toMatchObject({
      tempC: -0.9, snowfallDeltaCm: 0.84, snowfallChangeCm: 4.83, tempChangeC: 0.8
    });
    expect(final.verdictText).toContain("+4.83 cm");
    expect(computeCorridorDiff(three, [two, one])).toEqual(final);
  });

  it("does not invent a prior reading", () => {
    expect(computeCorridorDiff(one).checkpoints[0]?.snowfallDeltaCm).toBeNull();
    expect(computeCorridorDiff(one).previousRunTimeUtc).toBeNull();
  });

  it.each([three, { ...one, mode: "LIVE" as const }, { ...one, windowDate: "2026-12-11" }])(
    "rejects duplicate, mixed-mode and mismatched-window comparisons %#", prior => {
      expect(() => computeCorridorDiff(three, [prior])).toThrow();
    });

  it("rejects duplicated predecessor and newer predecessor", () => {
    expect(() => computeCorridorDiff(three, [two, two])).toThrow();
    expect(() => computeCorridorDiff(one, [two])).toThrow();
  });

  it.each(["snowfall", "temperature_2m", "wind_gusts_10m"])("rejects null %s", name => {
    const raw = structuredClone(replayRaw(1)) as { hourly: Record<string, unknown[]> }[];
    const h = raw[2]!.hourly;
    h[name]![h.time!.indexOf("2026-12-10T01:00")] = null;
    expect(() => normalize(raw, "REPLAY", one.runTimeUtc)).toThrow();
  });

  it("rejects invalid units, missing hours and wrong run reference", () => {
    const raw = JSON.stringify(replayRaw(1));
    for (const broken of [raw.replace('"cm"', '"mm"'), raw.replace('10T02:00', '10T03:00')]) {
      expect(() => normalize(JSON.parse(broken), "REPLAY", one.runTimeUtc)).toThrow();
    }
    expect(() => normalize(replayRaw(1), "REPLAY", two.runTimeUtc)).toThrow();
    expect(() => normalize([], "LIVE", one.runTimeUtc)).toThrow();
  });

  it("aligns initialized forecasts to the same crossing day", () => {
    expect(liveRun(Date.parse("2026-12-07T00:01Z"))).toBe(two.runTimeUtc);
    expect(windowFor("LIVE", one.runTimeUtc)).toBe("2026-12-07");
    expect(windowFor("LIVE", two.runTimeUtc)).toBe("2026-12-07");
    const older = normalize(replayRaw(1), "LIVE", one.runTimeUtc, "2026-12-07");
    const newer = normalize(replayRaw(2), "LIVE", two.runTimeUtc);
    expect(computeCorridorDiff(newer, [older]).previousRunTimeUtc).toBe(one.runTimeUtc);
  });
});

describe("signal precedence", () => {
  it("separates one run, stable cold and a measured three-degree drop", () => {
    const stable = { ...one, runTimeUtc: two.runTimeUtc };
    expect(computeCorridorDiff(one).reason).toBe("SINGLE RUN");
    expect(computeCorridorDiff(stable,[one])).toMatchObject({ signal:"CAUTION", reason:"SUB-ZERO" });
    const cold = structuredClone(stable);
    cold.checkpoints[3].tempC -= 3;
    expect(computeCorridorDiff(cold,[one])).toMatchObject({ signal:"CAUTION", reason:"SHIFTING" });
    expect(() => computeCorridorDiff(three,[one])).toThrow();
  });
  it.each([
    [1.49, 0.99, -1.99, -2.9, "GO"],
    [1.5, 0, 0, 0, "CAUTION"], [0, 1, 0, 0, "CAUTION"],
    [0, 0, 0, -3, "CAUTION"], [0, 0, -2, 0, "CAUTION"],
    [1.99, 0, -4, 0, "CAUTION"], [3.99, 2.99, -3.99, 0, "CAUTION"],
    [4, 0, 0, 0, "HOLD"], [0, 3, 0, 0, "HOLD"], [2, 0, -4, 0, "HOLD"]
  ] as const)("snow %s, rise %s, low %s, drop %s gives %s", (snow, rise, low, drop, expected) => {
    expect(evaluateSignal({ maxPortalSnowfallCm: snow, maxSnowfallDeltaCm: rise,
      minPortalTempC: low, tempDeltaC: drop })).toBe(expected);
  });
  it("refuses invalid metrics", () => {
    expect(() => evaluateSignal({ ...final.metrics, minPortalTempC: NaN })).toThrow();
  });
});

describe("verdict labels match the actual trigger", () => {
  it.each([
    [0, 0, 1, 0, "PRIOR SWING"],
    [0, 0, -6.1, 0, "SUB-ZERO"],
    [0, 0.99, -2, 2.99, "SUB-ZERO"],
    [1.5, 0, 1, 0, "SNOW ADVISORY"],
    [0, 1, -2, 0, "SHIFTING"],
    [0, 0, -2, 3, "SHIFTING"],
    [0, 0, -2, -3, "SHIFTING"],
    [4, 2.99, 0, 0, "HEAVY PORTAL SNOW"],
    [2, 0, -4, 0, "COLD + SNOW"],
    [4, 3, 0, 0, "VOLATILE FLIP"]
  ] as const)("snow %s, rise %s, low %s, temperature change %s gives %s", (snow, rise, low, change, reason) => {
    const m = { maxPortalSnowfallCm:snow, maxSnowfallDeltaCm:rise, minPortalTempC:low, tempDeltaC:change };
    expect(signalReason(evaluateSignal(m), m, [one,two])).toBe(reason);
  });
  it("distinguishes a first dry cold run from a stale observation", () => {
    const m = { maxPortalSnowfallCm:0, maxSnowfallDeltaCm:0, minPortalTempC:-6.1, tempDeltaC:0 };
    expect(signalReason(evaluateSignal(m), m, [one])).toBe("SINGLE RUN");
    expect(signalReason("STALE_LKG", m, [one])).toBe("LAST VERIFIED");
  });
});

describe("checkpoint risk and model grid", () => {
  it.each([[-0.1, true], [0, true], [0.1, false]] as const)(
    "uses the lowest hourly air temperature of %s°C even at zero snowfall", (low, expected) => {
      const raw = structuredClone(replayRaw(3)) as {
        hourly: { time:string[]; temperature_2m:number[]; snowfall:number[] };
      }[];
      const h = raw[4]!.hourly;
      const first = h.time.indexOf(REPLAY_DATE + "T01:00");
      expect(first).toBeGreaterThanOrEqual(0);
      h.temperature_2m.splice(first, 3, 2, low, 1);
      h.snowfall.splice(first, 3, 0, 0, 0);
      const point = normalize(raw, "REPLAY", three.runTimeUtc).checkpoints[4];
      expect(point).toMatchObject({ id:"sissu", tempC:low, snowfallCm:0, blackIceRisk:expected });
    });

  it("marks Sissu only for matching returned coordinates without copying the North Portal forecast", () => {
    const raw = structuredClone(replayRaw(3)) as {latitude:number; longitude:number}[];
    const north = raw[3]!;
    const sissu = raw[4]!;
    const read = () => normalize(raw, "REPLAY", three.runTimeUtc).checkpoints;
    expect(read()[4].sharesGridWith).toBeUndefined();
    sissu.latitude = north.latitude;
    expect(read()[4].sharesGridWith).toBeUndefined();
    sissu.longitude = north.longitude;
    const cells = read();
    expect(cells[4]).toMatchObject({ sharesGridWith:"north_portal", snowfallCm:0.56 });
    expect(cells.slice(0,4).every(c=>c.sharesGridWith === undefined)).toBe(true);
    expect(cells[3].snowfallCm).toBe(2.87);
  });

  it("uses each run's own Sissu values and recomputes flags for a different window", () => {
    expect(CHECKPOINTS[4]).toMatchObject({ id:"sissu", lat:32.4785, lon:77.1255, elevation:3120 });
    expect(final.comparisonRuns.map(r => r.checkpoints[4].snowfallCm)).toEqual([1.26,1.54,0.56]);
    expect(final.checkpoints.map(c => c.blackIceRisk)).toEqual([false,false,true,true,true]);
    const late = normalize(replayRaw(3),"REPLAY",three.runTimeUtc,REPLAY_DATE,1);
    expect(late.checkpoints[3].blackIceRisk).toBe(false);
  });
});

describe("publication invariants", () => {
  const latest = { ...final, lastAttemptUtc: "2026-12-18T01:00:00.000Z" };
  it("accepts only a first or strictly newer run", () => {
    expect(canPublish(undefined, one.runTimeUtc)).toBe(true);
    expect(canPublish(one.runTimeUtc, two.runTimeUtc)).toBe(true);
    expect(canPublish(two.runTimeUtc, two.runTimeUtc)).toBe(false);
    expect(canPublish(three.runTimeUtc, one.runTimeUtc)).toBe(false);
    expect(() => canPublish(three.runTimeUtc, "banana")).toThrow();
  });
  it.each(["429", "TIMEOUT", "5XX"] as const)("preserves STALE_LKG on %s", fault => {
    const stale = markStaleLkg(latest, fault, "2026-12-18T01:02:00.000Z");
    expect(stale).toMatchObject({ isStale: true, staleReason: fault, status: "STALE_LKG",
      signal: "HOLD", checkpoints: latest.checkpoints, runTimeUtc: latest.runTimeUtc });
    expect(stale?.checkpoints).toBe(latest.checkpoints);
    expect(latest).not.toHaveProperty("isStale");
    expect(markStaleLkg(undefined, fault, latest.lastAttemptUtc)).toBeUndefined();
    expect(markStaleLkg(latest, fault, "2026-12-18T00:00:00.000Z")).toBe(latest);
  });
  it("isolates keys and rejects invalid requests", () => {
    expect(partition("LIVE")).not.toBe(partition("REPLAY"));
    expect(Trigger.parse({ mode: "LIVE" }).injectFault).toBe("NONE");
    for (const req of [{ mode: "live" }, { mode: "LIVE", runStep: 2 },
      { mode: "REPLAY", runStep: 4 }, { mode: "LIVE", runTimeUtc: "forged" },
      { mode: "REPLAY", injectFault: "429", simulateOutOfOrder: true }]) {
      expect(Trigger.safeParse(req).success).toBe(false);
    }
  });
});
