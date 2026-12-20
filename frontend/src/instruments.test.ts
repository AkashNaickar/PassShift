import { describe, expect, it } from "vitest";
import { computeSuite, replayTimes } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";
import {
  activeClauseIndex, CORRIDOR_SIGNAL_ZONES, dwellGap, elevationSummary, executionWaterfall,
  freezingLevel, revisionTrack, scriptClauses, snowGauge
} from "./instruments";
import { tunnelKeys } from "./tunnelCache";

const frames = replayTimes("REPLAY").map((runTimeUtc, i) => ({ runTimeUtc, raw: replayRaw((i + 1) as 1 | 2 | 3) }));
const suite = computeSuite("REPLAY", frames[2]!, frames.slice(0, 2));
const first = suite.windows[0]!;

describe("freezing-level band", () => {
  it("interpolates the 0°C altitude to the nearest 10 m from the five checkpoints", () => {
    const level = freezingLevel([{ tempC: 5.7 }, { tempC: 2.3 }, { tempC: -0.9 }, { tempC: -1.2 }, { tempC: -3.1 }]);
    expect(level).toMatchObject({ kind: "level", altitudeM: 2900, label: "0°C air · ~2,900 m" });
    expect(level.y).toBeLessThan(250);
    expect(level.y).toBeGreaterThan(36);
  });
  it("parks at the top when every checkpoint is above freezing and at the base when all are sub-zero", () => {
    expect(freezingLevel([{ tempC: 8.4 }, { tempC: 5 }, { tempC: 1.2 }, { tempC: 0.8 }, { tempC: 0.2 }]))
      .toMatchObject({ kind: "above", label: "All checkpoints >0°C", y: 36 });
    expect(freezingLevel([{ tempC: 0 }, { tempC: -2 }, { tempC: -4 }, { tempC: -6 }, { tempC: -8 }]))
      .toMatchObject({ kind: "below", label: "Sub-zero corridor", y: 250 });
  });
});

describe("distance-to-flip snow gauge", () => {
  it("reads corridor-1 snow thresholds for 2WD and 4x4", () => {
    expect(snowGauge(0, "4X4")).toMatchObject({ caution: 1.5, hold: 4, margin: "1.50 cm to CAUTION", signal: "GO" });
    expect(snowGauge(5.11, "4X4")).toMatchObject({ margin: "1.11 cm over HOLD", signal: "HOLD" });
    expect(snowGauge(2.6, "2WD")).toMatchObject({ caution: 1, hold: 2.5, margin: "0.10 cm over HOLD", signal: "HOLD" });
    expect(snowGauge(0, "2WD")).toMatchObject({ margin: "1.00 cm to CAUTION" });
  });
  it("keeps the weather needle fixed when 2WD thresholds slide", () => {
    expect(snowGauge(5.11, "2WD").valuePct).toBe(snowGauge(5.11, "4X4").valuePct);
    expect(snowGauge(5.11, "2WD").holdPct).toBeLessThan(snowGauge(5.11, "4X4").holdPct);
  });
  it("holds 2WD at 1.54 cm in -2.3°C cold air but only cautions when warm", () => {
    expect(snowGauge(1.54, "2WD", -2.3)).toMatchObject({
      signal: "HOLD", coldSnowHold: true, combinedSnowCm: 1.5, combinedTempC: -2, coldCautionC: 0,
      margin: "0.04 cm over HOLD", holdPct: 25
    });
    expect(snowGauge(1.54, "2WD", 5)).toMatchObject({
      signal: "CAUTION", coldSnowHold: false, margin: "0.96 cm to HOLD"
    });
  });
});

describe("revision ghost-track bars", () => {
  it("classifies one-way surges as flip and hidden reversals as whipsaw", () => {
    expect(revisionTrack([0.28, 4.27, 5.11])).toMatchObject({ state: "flip", signal: "HOLD", domainMax: 6, net: 4.83 });
    expect(revisionTrack([5.11, 1.68, 4.9])).toMatchObject({ state: "whipsaw", signal: "CAUTION", swing: 6.65 });
    expect(revisionTrack([0, 0, 0])).toMatchObject({ state: "flat", signal: "GO" });
  });
  it("normalizes tracks to max(6 cm, row maximum)", () => {
    const track = revisionTrack([0, 2, 7.2]);
    expect(track.domainMax).toBe(7.2);
    expect(track.x.at(-1)).toBeCloseTo(94, 1);
    expect(track.x[0]).toBe(4);
  });
});

describe("daylight dwell ribbon", () => {
  it("switches between stay and back-to-back labels and rejects backwards pairs", () => {
    expect(dwellGap(0, 2, "Sissu")).toEqual({ gapHours: 3, text: "~3h in Sissu", tone: "stay" });
    expect(dwellGap(1, 2, "Sissu")).toEqual({ gapHours: 0, text: "Back-to-back · 0h gap", tone: "zero" });
    expect(dwellGap(2, 1, "Sissu")).toBeUndefined();
  });
});

describe("corridor signal strip and audio clauses", () => {
  it("splits EN and HI scripts into weighted clauses", () => {
    const en = "Manali to Sissu. Use caution. Corridor low, minus 7 degrees Celsius.";
    const hi = "मनाली से सिस्सू। सावधानी बरतें। न्यूनतम तापमान माइनस 7 डिग्री।";
    expect(scriptClauses(en)).toEqual(["Manali to Sissu.", "Use caution.", "Corridor low,", "minus 7 degrees Celsius."]);
    expect(scriptClauses(hi)).toHaveLength(3);
    const clauses = scriptClauses(en);
    const lengths = clauses.map(clause => clause.length);
    expect(activeClauseIndex(lengths, 0)).toBe(0);
    expect(activeClauseIndex(lengths, 0.5)).toBeGreaterThan(0);
    expect(activeClauseIndex(lengths, 1)).toBe(clauses.length - 1);
  });
  it("uses the documented tunnel length and coverage zones", () => {
    expect(CORRIDOR_SIGNAL_ZONES.map(zone => zone.name + " · " + zone.status)).toEqual([
      "Manali · 4G/5G", "Solang · Weak", "Atal Tunnel · No Signal", "Sissu · Limited"
    ]);
    expect(CORRIDOR_SIGNAL_ZONES[2].detail).toBe("9.02 km");
  });
});

describe("execution waterfall and predicate diff inputs", () => {
  const base = { steps: ["FetchForecast", "ArchiveSnapshot", "ComputeAndPublish"], status: "SUCCEEDED", output: { status: "PUBLISHED" } };
  it("uses real timings when provided and scales proportional bars", () => {
    const result = executionWaterfall({ ...base, stepTimings: [
      { name: "FetchForecast", durationMs: 400 }, { name: "ArchiveSnapshotToS3", durationMs: 200 },
      { name: "ComputeAndPublish", durationMs: 600 }
    ] }, false);
    expect(result.kind).toBe("steps");
    expect(result.segments.map(segment => [segment.label, segment.durationMs, segment.startMs])).toEqual([
      ["FetchForecast", 400, 0], ["ArchiveSnapshot", 200, 400], ["ComputeAndPublish", 600, 600]
    ]);
    expect(result.totalMs).toBe(1200);
  });
  it("renders the deterministic 429 retry timeline for replay fixtures", () => {
    const result = executionWaterfall({
      steps: ["FetchForecast", "MarkStaleLKG"], failures: ["UpstreamRateLimitError", "UpstreamRateLimitError", "UpstreamRateLimitError"],
      status: "SUCCEEDED", output: { status: "STALE_LKG" }
    }, true);
    expect(result.kind).toBe("retry");
    expect(result.segments.map(segment => segment.label)).toEqual([
      "FetchForecast #1 · 429", "Backoff", "#2 · 429", "#3 · 429", "MarkStaleLKG · PRESERVED"
    ]);
  });
});

describe("elevation profile summary", () => {
  it("shows elevation offsets with the corridor-1 grid-bias note", () => {
    expect(elevationSummary(3060, 3000)).toMatchObject({ deltaM: 60, label: "Δ +60 m higher than grid" });
    expect(elevationSummary(3120, 3120)).toMatchObject({ deltaM: 0, label: "0 m offset · grid aligned" });
    expect(elevationSummary(2050, 2070).label).toBe("Δ −20 m lower than grid");
    expect(elevationSummary(3060, 3000).note).toContain("6.5°C / 1,000 m");
  });
});

describe("tunnel cache keys", () => {
  it("isolates snapshots and audio by run, window, vehicle and language", () => {
    const input = { mode: "REPLAY", runTimeUtc: first.runTimeUtc, windowDate: first.windowDate, slot: 0, vehicle: "2WD", lang: "en" as const };
    const en = tunnelKeys(input, "https://passshift.example");
    const hi = tunnelKeys({ ...input, lang: "hi" }, "https://passshift.example");
    expect(en.snapshot).toBe(hi.snapshot);
    expect(en.audio).not.toBe(hi.audio);
    expect(en.audio).toContain("/REPLAY/2026-12-07T00:00:00Z/2026-12-10/0/2WD/brief-en.mp3");
  });
});
