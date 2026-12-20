import { describe, expect, it } from "vitest";
import { computeSuite, replayTimes } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";
import { departurePlan, timeUntil, weatherAdvice, type DayForecast } from "./departure";

const frames = replayTimes("REPLAY").map((runTimeUtc, i) => ({
  runTimeUtc,
  raw: replayRaw((i + 1) as 1 | 2 | 3)
}));
const fixtures = computeSuite("REPLAY", frames[2]!, frames.slice(0, 2)).windows;
const day: DayForecast = { windows: fixtures, isStale: false };
const now = Date.parse("2026-12-20T00:00:00Z");

function replaceWindow(slot: number, patch: Record<string, unknown>): DayForecast {
  return {
    ...day,
    windows: day.windows.map(w => w.slot === slot ? { ...w, ...patch } : w)
  };
}

const liveNow = Date.parse("2026-12-19T20:00:00Z");

function replayDay(date: string, patches: Record<number, Record<string, unknown>> = {}): DayForecast {
  return {
    ...day,
    windows: day.windows.map(w => ({ ...w, windowDate: date, ...(patches[w.slot] ?? {}) }))
  };
}

function liveDay(date: string, patches: Record<number, Record<string, unknown>> = {}): DayForecast {
  return {
    ...day,
    windows: day.windows.map(w => ({
      ...w,
      mode: "LIVE" as const,
      windowDate: date,
      ...(patches[w.slot] ?? {})
    }))
  };
}

const clearMetrics = (base: (typeof fixtures)[number]["metrics"], rise = 0) => ({
  ...base, maxPortalSnowfallCm: 0, minPortalTempC: 2, maxSnowfallDeltaCm: rise
});

describe("departure recommendation", () => {
  it("plans a 2WD HOLD slot 0 to the midday GO window with a 6 hour delay", () => {
    const plan = departurePlan(day, 0, "2WD", now);
    expect(plan).not.toBeNull();
    expect(plan!.current).toMatchObject({ slot: 0, signal: "HOLD" });
    expect(plan!.alternative).toMatchObject({ slot: 2, signal: "GO" });
    expect(plan!.delayHours).toBe(6);
    expect(plan!.returnWarning).toBeUndefined();
  });

  it("rejects stale forecasts", () => {
    expect(departurePlan({ ...day, isStale: true }, 0, "2WD", now)).toBeNull();
  });

  it("rejects single-run forecasts", () => {
    const singleRun = {
      ...day,
      windows: day.windows.map(w => ({
        ...w,
        comparisonRuns: [w.comparisonRuns.at(-1)!]
      }))
    };
    expect(departurePlan(singleRun, 0, "2WD", now)).toBeNull();
  });

  it("rejects mismatched top-level and comparison runs", () => {
    const mismatchedWindowRun = replaceWindow(1, { runTimeUtc: "2026-12-07T06:00:00Z" });
    expect(departurePlan(mismatchedWindowRun, 0, "2WD", now)).toBeNull();

    const mismatchedComparisonRun = {
      ...day,
      windows: day.windows.map((w, i) => i === 1 ? {
        ...w,
        comparisonRuns: w.comparisonRuns.map((run, j) => j === 0
          ? { ...run, runTimeUtc: "2026-12-06T18:00:00Z" }
          : run)
      } : w)
    };
    expect(departurePlan(mismatchedComparisonRun, 0, "2WD", now)).toBeNull();
  });

  it("rejects a LIVE window once its IST start is reached", () => {
    const live = {
      ...day,
      windows: day.windows.map(w => ({ ...w, mode: "LIVE" as const }))
    };
    const start = Date.parse("2026-12-10T11:30:00+05:30");
    expect(departurePlan(live, 2, "2WD", start)).toBeNull();
    expect(departurePlan(live, 2, "2WD", start - 60_000)).not.toBeNull();
  });

  it("prevents a later alternative when the return is before or at the outbound slot", () => {
    const earlierDay: DayForecast = {
      ...day,
      windows: day.windows.map(w => ({ ...w, windowDate: "2026-12-09" }))
    };
    const backs = [
      { day: earlierDay, date: "2026-12-09", slot: 2 },
      { day, date: day.windows[0]!.windowDate, slot: 0 }
    ];
    for (const back of backs) {
      const plan = departurePlan(day, 0, "2WD", now, back);
      expect(plan).not.toBeNull();
      expect(plan!.alternative).toBeUndefined();
      expect(plan!.delayHours).toBeUndefined();
      expect(plan!.returnWarning).toBe("Your return must start after your outbound crossing.");
    }
  });

  it("warns when the return forecast is stale", () => {
    const plan = departurePlan(day, 0, "2WD", now, {
      day: { ...day, isStale: true },
      date: day.windows[2]!.windowDate,
      slot: 2
    });
    expect(plan).not.toBeNull();
    expect(plan!.home).toBeUndefined();
    expect(plan!.alternative).toBeUndefined();
    expect(plan!.delayHours).toBeUndefined();
    expect(plan!.returnWarning).toBe("We can’t confirm the return forecast. Check your return time before leaving.");
  });

  it("accepts a supported safe overnight LIVE return, including slot 0", () => {
    const outDay = liveDay("2026-12-20", {
      1: { signal: "GO", metrics: clearMetrics(day.windows[1]!.metrics) }
    });
    const backDay = liveDay("2026-12-21", {
      0: { signal: "GO", metrics: clearMetrics(day.windows[0]!.metrics) }
    });
    const plan = departurePlan(outDay, 1, "2WD", liveNow, {
      day: backDay,
      date: "2026-12-21",
      slot: 0
    });
    expect(plan).not.toBeNull();
    expect(plan!.home).toMatchObject({ windowDate: "2026-12-21", slot: 0, signal: "GO" });
    expect(plan!.returnWarning).toBeUndefined();
  });

  it("warns when an overnight LIVE return is a return trap", () => {
    const outDay = liveDay("2026-12-20", {
      1: { signal: "GO", metrics: clearMetrics(day.windows[1]!.metrics) }
    });
    const backDay = liveDay("2026-12-21", {
      0: { signal: "GO", metrics: clearMetrics(day.windows[0]!.metrics, 2) }
    });
    const plan = departurePlan(outDay, 1, "2WD", liveNow, {
      day: backDay,
      date: "2026-12-21",
      slot: 0
    });
    expect(plan).not.toBeNull();
    expect(plan!.home).toBeDefined();
    expect(plan!.returnWarning).toBe("Conditions could worsen on the way back. Review your return before leaving.");
    expect(plan!.alternative).toBeUndefined();
  });

  it("guards unsupported overnight return dates before calling the trap", () => {
    const outDay = liveDay("2026-12-20", {
      1: { signal: "GO", metrics: clearMetrics(day.windows[1]!.metrics) }
    });
    const backDay = liveDay("2026-12-23", {
      0: { signal: "GO", metrics: clearMetrics(day.windows[0]!.metrics) }
    });
    const plan = departurePlan(outDay, 1, "2WD", liveNow, {
      day: backDay,
      date: "2026-12-23",
      slot: 0
    });
    expect(plan).not.toBeNull();
    expect(plan!.returnWarning).toContain("one or two days later");
  });

  it("guards overnight replay returns and mixed forecast runs with warnings", () => {
    const replayOut = replayDay("2026-12-10");
    const replayBack = replayDay("2026-12-11");
    const replayPlan = departurePlan(replayOut, 1, "2WD", now, {
      day: replayBack,
      date: "2026-12-11",
      slot: 0
    });
    expect(replayPlan).not.toBeNull();
    expect(replayPlan!.returnWarning).toContain("LIVE");

    const liveOut = liveDay("2026-12-20", {
      1: { signal: "GO", metrics: clearMetrics(day.windows[1]!.metrics) }
    });
    const mixedBack = liveDay("2026-12-21", {
      0: { signal: "GO", metrics: clearMetrics(day.windows[0]!.metrics), runTimeUtc: frames[1]!.runTimeUtc }
    });
    const mixedPlan = departurePlan(liveOut, 1, "2WD", liveNow, {
      day: mixedBack,
      date: "2026-12-21",
      slot: 0
    });
    expect(mixedPlan).not.toBeNull();
    expect(mixedPlan!.home).toBeUndefined();
    expect(mixedPlan!.returnWarning).toBe("We can’t confirm the return forecast. Check your return time before leaving.");
  });

  it("guards invalid calendar dates on returns with a warning", () => {
    const replayPlan = departurePlan(replayDay("2026-02-30"), 1, "2WD", now, {
      day: replayDay("2026-03-01"),
      date: "2026-03-01",
      slot: 0
    });
    expect(replayPlan).not.toBeNull();
    expect(replayPlan!.returnWarning).toContain("return date");

    const livePlan = departurePlan(liveDay("2026-12-20"), 1, "2WD", liveNow, {
      day: liveDay("2026-12-32"),
      date: "2026-12-32",
      slot: 0
    });
    expect(livePlan).not.toBeNull();
    expect(livePlan!.returnWarning).toContain("return date");
  });

  it("does not suggest a later window when the current window is already GO", () => {
    const plan = departurePlan(day, 1, "2WD", now);
    expect(plan).not.toBeNull();
    expect(plan!.current).toMatchObject({ slot: 1, signal: "GO" });
    expect(plan!.alternative).toBeUndefined();
    expect(plan!.delayHours).toBeUndefined();
  });

  it("adjusts the signal by vehicle profile only", () => {
    const dayWithTwoWheelSnow = replaceWindow(3, {
      metrics: { ...fixtures[3]!.metrics, maxPortalSnowfallCm: 1.2 }
    });
    const fourByFour = departurePlan(dayWithTwoWheelSnow, 3, "4X4", now);
    const twoWheelDrive = departurePlan(dayWithTwoWheelSnow, 3, "2WD", now);
    expect(fourByFour).not.toBeNull();
    expect(twoWheelDrive).not.toBeNull();
    expect(fourByFour!.current).toMatchObject({ signal: "GO", adjusted: false });
    expect(fourByFour!.otherSignal).toBe("CAUTION");
    expect(twoWheelDrive!.current).toMatchObject({ signal: "CAUTION", reason: "PORTAL SNOW", adjusted: true });
    expect(twoWheelDrive!.current.verdictText).toContain("2WD planning threshold reached");
    expect(twoWheelDrive!.otherSignal).toBe("GO");
  });
});

describe("departure timing and advice", () => {
  it("does not show a countdown for REPLAY windows", () => {
    const replay = day.windows[2]!;
    expect(replay.mode).toBe("REPLAY");
    expect(timeUntil(replay, Date.parse("2026-12-10T11:25:00+05:30"))).toBeUndefined();
  });

  it("computes LIVE timeUntil against the IST window start", () => {
    const live = { ...day.windows[2]!, mode: "LIVE" as const, windowDate: "2026-12-20" };
    expect(timeUntil(live, Date.parse("2026-12-20T05:30:00Z"))).toBe("30m");
    expect(timeUntil(live, Date.parse("2026-12-20T03:45:00Z"))).toBe("2h 15m");
    expect(timeUntil(live, Date.parse("2026-12-20T06:00:00Z"))).toBeUndefined();
  });

  it("adds the 2WD note to HOLD weather advice only when adjusted", () => {
    const hold = day.windows[0]!;
    const standard = weatherAdvice(hold, false);
    expect(standard).toBe("Wait. South Portal could get 5.11 cm of snow in three hours.");
    expect(weatherAdvice(hold, true)).toBe(standard + " That’s too much for the 2WD plan.");
  });

  it("weatherAdvice GO mentions road access", () => {
    const go = day.windows[2]!;
    expect(go.signal).toBe("GO");
    expect(weatherAdvice(go, false)).toMatch(/road (?:access|is open)/i);
  });

  it.each([
    [0, 1.54, "rose"],
    [1.54, 0, "fell"]
  ] as const)("weatherAdvice reports SHIFTING South Portal snow %s → %s (%s)", (from, to, direction) => {
    const base = day.windows[0]!;
    const source = base.comparisonRuns.at(-1)!;
    const comparisonRuns = [from, to].map((snowfallCm, i) => {
      const checkpoints = structuredClone(source.checkpoints);
      checkpoints[2].snowfallCm = snowfallCm;
      return { ...base.comparisonRuns[i]!, checkpoints };
    });
    const shifting = {
      ...base,
      signal: "CAUTION" as const,
      reason: "SHIFTING",
      comparisonRuns
    };
    const advice = weatherAdvice(shifting, false);
    expect(advice).toContain("South Portal");
    expect(advice).toContain(direction);
    expect(advice).toMatch(/rose|fell/);
    expect(advice).toContain("0.00");
    expect(advice).toContain("1.54");
    expect(advice).toContain("Check again");
  });
});
