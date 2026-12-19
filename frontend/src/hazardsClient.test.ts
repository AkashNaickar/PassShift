import { describe, expect, it } from "vitest";
import type { HazardReport } from "@passshift/shared";
import { groupHazardReports } from "./hazardsClient";

const report = (id: string, checkpointId: HazardReport["checkpointId"], hazardType: HazardReport["hazardType"]): HazardReport => ({
  id, checkpointId, hazardType, reportedAtUtc: "2026-12-19T12:00:00Z",
  expiresAt: "2026-12-19T18:00:00Z", source: "DYNAMODB"
});

describe("map hazard report grouping", () => {
  it("groups overlapping reports by checkpoint and keeps first-seen order", () => {
    const groups = groupHazardReports([
      report("a", "solang", "HEAVY_SLUSH"),
      report("b", "north_portal", "WHITEOUT"),
      report("c", "solang", "BLACK_ICE"),
      report("d", "solang", "HEAVY_SLUSH")
    ]);
    expect(groups.map(([checkpoint, items]) => [checkpoint, items.map(item => item.id)])).toEqual([
      ["solang", ["a", "c", "d"]],
      ["north_portal", ["b"]]
    ]);
  });

  it("returns an empty list when no reports are active", () => {
    expect(groupHazardReports([])).toEqual([]);
  });
});
