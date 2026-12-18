import { describe, expect, it } from "vitest";
import {
  computeCorridorDiff, evaluateCorridorForVehicle, evaluateSignal, formatFreshness, formatRunIST, signalReason
} from "@passshift/shared";
import { replaySnapshot } from "@passshift/shared/replay";

const runs = [replaySnapshot(1), replaySnapshot(2)];

describe("vehicle planning rules", () => {
  it.each([
    [0.99, 0.1, "GO", "GO", "PRIOR SWING"],
    [1, 0.1, "GO", "CAUTION", "PORTAL SNOW"],
    [0, 0, "GO", "CAUTION", "COLD AIR"],
    [0, -0.4, "GO", "CAUTION", "COLD AIR"],
    [0, -6.1, "CAUTION", "CAUTION", "SUB-ZERO"],
    [1.49, -2, "CAUTION", "CAUTION", "SUB-ZERO"],
    [1.5, -1.99, "CAUTION", "CAUTION", "SNOW ADVISORY"],
    [1.5, -2, "CAUTION", "HOLD", "COLD + SNOW"],
    [2.49, 1, "CAUTION", "CAUTION", "SNOW ADVISORY"],
    [2.5, 1, "CAUTION", "HOLD", "PORTAL SNOW"],
    [4, 1, "HOLD", "HOLD", "HEAVY PORTAL SNOW"]
  ] as const)("snow %s and low %s change %s to %s for 2WD", (snow, low, standard, expected, label) => {
    const metrics = {maxPortalSnowfallCm:snow, minPortalTempC:low, maxSnowfallDeltaCm:0, tempDeltaC:0};
    const signal = evaluateSignal(metrics);
    const reason = signalReason(signal, metrics, runs);
    const base = Object.freeze({metrics, signal, reason, verdictText:"Base forecast"});
    expect(signal).toBe(standard);
    const two = evaluateCorridorForVehicle(base,"2WD");
    expect(two).toMatchObject({signal:expected, reason:label, adjusted:standard !== expected});
    if (two.adjusted) {
      expect(two.verdictText).toMatch(/≥|≤/);
      expect(two.verdictText).not.toMatch(/chance|only|likely/i);
    }
    expect(evaluateCorridorForVehicle(base,"4X4")).toEqual({
      signal:standard, reason, verdictText:"Base forecast", adjusted:false
    });
  });
  it("preserves an existing delta-triggered HOLD for both vehicles", () => {
    const flip = computeCorridorDiff(runs[1]!, [runs[0]!]);
    for (const vehicle of ["2WD","4X4"] as const) {
      expect(evaluateCorridorForVehicle(flip,vehicle)).toMatchObject({
        signal:"HOLD",reason:"VOLATILE FLIP",adjusted:false,verdictText:flip.verdictText
      });
    }
  });
});

describe("model clock and publication age", () => {
  it.each([["00","5:30 AM"], ["06","11:30 AM"], ["12","5:30 PM"], ["18","11:30 PM"]])(
    "%sZ reads as %s IST", (code,time) => {
      expect(formatRunIST("2026-12-18T"+code+":00:00Z")).toEqual({date:"18 Dec",time,utc:code+"Z UTC"});
    });
  it.each([[0,"just now"], [35,"35m ago"], [60,"1h ago"], [121,"2h 1m ago"], [1440,"1d ago"]] as const)(
    "uses the publication timestamp at %i minutes", (minutes,label) => {
      const published = "2026-12-18T07:29:09Z";
      expect(formatFreshness(published, Date.parse(published)+minutes*60000)).toBe("Updated "+label);
    });
  it("does not present invalid or future publication times as fresh", () => {
    expect(formatFreshness("bad",0)).toBe("Update time unavailable");
    expect(formatFreshness("2026-12-18T12:00:00Z",0)).toBe("Update time unavailable");
  });
});
