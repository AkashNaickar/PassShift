import assert from "node:assert/strict";

// A legacy S3 artifact has the original measurements but no derived flags.
// Compare all stored fields and check the two additions independently.
export function checkSnapshot(archived, displayed) {
  assert.deepEqual(displayed.checkpoints.map(p => p.id), ["manali","solang","south","north","sissu"]);
  const north = archived.checkpoints[3];
  const expected = archived.checkpoints.map(point => {
    const blackIceRisk = Math.min(...point.hours.map(h => h.air)) <= 0;
    assert.equal(point.tempC, Math.min(...point.hours.map(h => h.air)));
    if ("blackIceRisk" in point) assert.equal(point.blackIceRisk, blackIceRisk);
    const shared = point.id === "sissu" && point.grid.every((v,i) => v === north.grid[i]);
    if (!shared) assert.equal(point.sharesGridWith, undefined);
    if ("sharesGridWith" in point) assert.equal(point.sharesGridWith, "north_portal");
    return { ...point, blackIceRisk, ...(shared ? {sharesGridWith:"north_portal"} : {}) };
  });
  assert.deepEqual(displayed.checkpoints, expected);
}

export function checkComparison(archived, displayed) {
  checkSnapshot(archived,displayed);
  assert.equal(archived.comparisonRuns.length,displayed.comparisonRuns.length);
  archived.comparisonRuns.forEach((run,i) => {
    const view = displayed.comparisonRuns[i];
    checkSnapshot(run,view);
    assert.deepEqual(run,{...view,checkpoints:run.checkpoints});
  });
  assert.equal(archived.reason,displayed.reason);
  assert.deepEqual(archived, { ...displayed,
    checkpoints:archived.checkpoints, comparisonRuns:archived.comparisonRuns });
}
