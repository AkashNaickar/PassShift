import { describe, expect, it } from "vitest";
import { replayTimes } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";
import { crossingRows, summarizeStudy, type StudyRow } from "../../scripts/decision-study";

const date = "2026-12-10";
const times = replayTimes("WHIPSAW");
const runs = [1, 2, 3].map((step, index) => ({
  time: times[index]!,
  raw: replayRaw(step as 1 | 2 | 3, "WHIPSAW")
}));
const rows = crossingRows(date, runs);

describe("crossingRows decision study", () => {
  it("evaluates the three WHIPSAW cycles into eight rows for 2026-12-10", () => {
    expect(times).toEqual([
      "2026-12-07T00:00:00Z",
      "2026-12-08T00:00:00Z",
      "2026-12-09T00:00:00Z"
    ]);
    expect(rows).toHaveLength(8);
    expect(new Set(rows.map(r => r.slot))).toEqual(new Set([0, 1, 2, 3]));
    expect(new Set(rows.map(r => r.profile))).toEqual(new Set(["2WD", "4X4"]));
    expect(rows.every(r => r.date === date && r.run === times[2])).toBe(true);
  });

  it("reports 4.90 cm portal snow and HOLD for 4X4 slot 0", () => {
    const row = rows.find(r => r.date === date && r.slot === 0 && r.profile === "4X4");
    expect(row).toMatchObject({
      portalCm: 4.9,
      latest: "HOLD",
      passshift: "HOLD"
    });
    expect(row?.portalCm).toBeCloseTo(4.9, 10);
  });

  it("rejects invalid run counts, cycles and ordering", () => {
    expect(() => crossingRows(date, runs.slice(0, 2))).toThrow("Expected the three preceding 00Z cycles");
    expect(() => crossingRows(date, [runs[1]!, runs[0]!, runs[2]!]))
      .toThrow("Expected the three preceding 00Z cycles");
    expect(() => crossingRows(date, [runs[0]!, runs[0]!, runs[2]!]))
      .toThrow("Expected the three preceding 00Z cycles");
    expect(() => crossingRows("2026-12-11", runs))
      .toThrow("Expected the three preceding 00Z cycles");
  });
});

describe("summarizeStudy", () => {
  it("keeps all baselines summing to eight over four unique window denominators", () => {
    const summary = summarizeStudy(rows);
    expect(summary.days).toBe(1);
    expect(summary.windows).toBe(4);
    expect(summary.evaluations).toBe(8);
    expect(summary.counts.map(c => c.key)).toEqual(["town", "endpoints", "latest", "passshift"]);
    for (const count of summary.counts) {
      expect(count.go + count.caution + count.hold).toBe(8);
    }
    expect(rows.filter(r => r.profile === "2WD")).toHaveLength(4);
  });

  it("rejects duplicate or missing rows", () => {
    expect(() => summarizeStudy([...rows, rows[0]!]))
      .toThrow("Missing or duplicate date, slot or vehicle");
    expect(() => summarizeStudy(rows.slice(0, -1)))
      .toThrow("Missing or duplicate date, slot or vehicle");
    expect(() => summarizeStudy(rows.filter(r => r.profile !== "4X4")))
      .toThrow("Missing or duplicate date, slot or vehicle");
    expect(() => summarizeStudy([]))
      .toThrow("Missing or duplicate date, slot or vehicle");
  });

  it("counts later alternatives only for the same date and vehicle", () => {
    const baseline = summarizeStudy(rows);
    expect(baseline.better).toBe(2);

    const otherVehicleOnly: StudyRow[] = rows.map(r => ({
      ...r,
      passshift: r.slot > 0 && r.profile === "4X4" ? "GO" : "HOLD"
    }));
    const otherVehicleSummary = summarizeStudy(otherVehicleOnly);
    expect(otherVehicleSummary.better).toBe(1);

    const earlierOnly: StudyRow[] = rows.map(r => ({
      ...r,
      passshift: r.profile === "4X4" || r.slot <= 1 ? "GO" : "HOLD"
    }));
    const earlierSummary = summarizeStudy(earlierOnly);
    expect(earlierSummary.eligible).toBe(1);
    expect(earlierSummary.better).toBe(0);
  });
});
