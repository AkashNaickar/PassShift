import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { canPublish, CheckpointId, computeCorridorDiff, evaluateCorridorForVehicle,
  isoTime, limits, replayTimes, revisionPath, type Signal, type Snapshot } from "@passshift/shared";

const settings = { seed:20261218, numRuns:2_000 };
const severity: Record<Signal, number> = { GO:0, CAUTION:1, HOLD:2 };
const cell = fc.record({ snow:fc.integer({min:0,max:500}), air:fc.integer({min:-500,max:500}) });
const forecast = fc.tuple(cell, cell, cell, cell, cell);
const forecasts = fc.tuple(forecast, forecast, forecast);
type Forecast = typeof forecast extends fc.Arbitrary<infer T> ? T : never;

function snapshot(points: Forecast, index: number): Snapshot {
  function reading(i: number): Snapshot["checkpoints"][number] {
    const {snow, air} = points[i]!;
    const hour = {snow:snow / 100, air:air / 100, gust:0};
    return {
      id:CheckpointId.options[i]!, grid:[32, 77], hours:[hour, {...hour, snow:0}, {...hour, snow:0}],
      snowfallCm:hour.snow, tempC:hour.air, blackIceRisk:air <= 0, gustKmh:0
    };
  }
  return {mode:"REPLAY", runTimeUtc:replayTimes("REPLAY")[index]!, slot:0, windowDate:"2026-12-10",
    checkpoints:[reading(0), reading(1), reading(2), reading(3), reading(4)]};
}

const evaluate = ([first, second, current]: [Forecast, Forecast, Forecast]) =>
  computeCorridorDiff(snapshot(current, 2), [snapshot(first, 0), snapshot(second, 1)]);
const portal = (index: number) => index === 2 || index === 3;
function amend(points: Forecast, field: "snow" | "air", amount: number) {
  return points.map((point, i) => portal(i) ? {...point, [field]:point[field] + amount} : point) as Forecast;
}
const profiles = ["2WD", "4X4"] as const;

describe("forecast and publication invariants", () => {
  it("does not relax guidance for additional current portal snow or colder portal air across all runs", () => {
    fc.assert(fc.property(forecasts, fc.integer({min:1,max:500}), ([first, second, current], amount) => {
      const baseline = evaluate([first, second, current]);
      const snowier = evaluate([first, second, amend(current, "snow", amount)]);
      // A uniform downward shift preserves the separate absolute temperature-revision input.
      const colder = evaluate([amend(first, "air", -amount), amend(second, "air", -amount), amend(current, "air", -amount)]);
      const colderCurrent = evaluate([first, second, amend(current, "air", -amount)]);
      const alertCleared = Math.abs(baseline.metrics.tempDeltaC) >= limits.temperatureChangeC &&
        Math.abs(colderCurrent.metrics.tempDeltaC) < limits.temperatureChangeC;
      const isolated = computeCorridorDiff(snapshot(current, 2));
      const isolatedColder = computeCorridorDiff(snapshot(amend(current, "air", -amount), 2));
      for (const profile of profiles) {
        const level = (d: typeof baseline) => severity[evaluateCorridorForVehicle(d, profile).signal];
        expect(level(snowier)).toBeGreaterThanOrEqual(level(baseline));
        expect(level(colder)).toBeGreaterThanOrEqual(level(baseline));
        expect(level(isolatedColder)).toBeGreaterThanOrEqual(level(isolated));
        if (!alertCleared) expect(level(colderCurrent)).toBeGreaterThanOrEqual(level(baseline));
      }
    }), settings);
  });

  it("clears an absolute revision alert when cooling a warmer forecast below the revision cutoff", () => {
    const point = {snow:0, air:100};
    const prior: Forecast = [point, point, point, point, point];
    const warm = evaluate([prior, prior, amend(prior, "air", 300)]);
    const cooled = evaluate([prior, prior, amend(prior, "air", 299)]);
    expect(warm.metrics.tempDeltaC).toBe(3);
    expect(warm.evidence.primaryRule).toBe("TEMP_CHANGE");
    expect(warm.signal).toBe("CAUTION");
    expect(cooled.metrics.tempDeltaC).toBe(2.99);
    expect(cooled.metrics.minPortalTempC).toBe(3.99);
    expect(cooled.signal).toBe("GO");
  });

  it("keeps 2WD at least as restrictive as 4×4", () => {
    fc.assert(fc.property(forecasts, runs => {
      const diff = evaluate(runs);
      expect(severity[evaluateCorridorForVehicle(diff, "2WD").signal])
        .toBeGreaterThanOrEqual(severity[evaluateCorridorForVehicle(diff, "4X4").signal]);
    }), settings);
  });

  it("reports zero swing and no revision alerts for identical runs", () => {
    fc.assert(fc.property(forecast, points => {
      const diff = evaluate([points, points, points]);
      expect(revisionPath(diff).total).toBe(0);
      expect(diff.evidence.triggers.filter(trigger => trigger.metrics.some(
        metric => metric === "tempDeltaC" || metric === "maxSnowfallDeltaCm"))).toHaveLength(0);
    }), settings);
  });

  it("preserves verdicts, portal lows and swing when reversing the corridor", () => {
    const reverse = ([manali, solang, south, north, sissu]: Forecast): Forecast =>
      [sissu, solang, north, south, manali];
    fc.assert(fc.property(forecasts, ([first, second, current]) => {
      const forward = evaluate([first, second, current]);
      const backward = evaluate([reverse(first), reverse(second), reverse(current)]);
      for (const profile of profiles) {
        expect(evaluateCorridorForVehicle(backward, profile).signal)
          .toBe(evaluateCorridorForVehicle(forward, profile).signal);
      }
      expect(backward.metrics.minPortalTempC).toBe(forward.metrics.minPortalTempC);
      expect(revisionPath(backward).total).toBe(revisionPath(forward).total);
    }), settings);
  });

  it("converges on the exact newest model run in any attempt order", () => {
    const attempt = fc.record({cycle:fc.integer({min:0,max:30}), attemptId:fc.uuid()});
    const attempts = fc.array(attempt, {minLength:2,maxLength:16}).chain(rows =>
      fc.tuple(fc.constant(rows), fc.shuffledSubarray(rows, {minLength:rows.length})));
    fc.assert(fc.property(attempts, ([original, permuted]) => {
      const time = (cycle: number) => isoTime(Date.UTC(2026, 11, 1, cycle * 6));
      const newest = time(Math.max(...original.map(row => row.cycle)));
      let head: {runTimeUtc:string; attemptId:string} | undefined;
      for (const {cycle, attemptId} of permuted) {
        const runTimeUtc = time(cycle);
        if (canPublish(head?.runTimeUtc, runTimeUtc)) head = {runTimeUtc, attemptId};
      }
      expect(head).toEqual({runTimeUtc:newest, attemptId:permuted.find(row => time(row.cycle) === newest)!.attemptId});
    }), settings);
  });
});
