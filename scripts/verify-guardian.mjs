// Read-only toward LIVE. Writes only an isolated REPLAY session and test-sink watch.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const base = process.argv[2]?.replace(/\/$/, "");
assert.ok(base, "Supply the stack API URL");
const replayId = randomUUID();
const date = "2026-12-10";
const windowId = "0530-0830";
const gaps = { watch: 10500, trigger: 2100 };
const last = { watch: 0, trigger: 0 };

async function api(path, options = {}) {
  const response = await fetch(base + "/v1/" + path, {
    ...options, signal: AbortSignal.timeout(12000)
  });
  const text = await response.text();
  assert.ok(response.ok, path + " HTTP " + response.status + (text ? " " + text.slice(0, 200) : ""));
  return JSON.parse(text);
}
const post = (path, body) => api(path, {
  method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" }
});
async function paced(kind, call) {
  const wait = last[kind] ? gaps[kind] - (Date.now() - last[kind]) : 0;
  if (wait > 0) await sleep(wait);
  try { return await call(); } finally { last[kind] = Date.now(); }
}
const watch = () => paced("watch", () => post("watches", {
  mode: "REPLAY", replayId, date, window: windowId, vehicle: "2WD",
  direction: "MANALI_TO_SISSU", leg: "outbound", channel: "test", preDeparture: true
}));

async function trigger(runStep) {
  return paced("trigger", async () => {
    const start = await post("ingest/trigger", { mode: "REPLAY", replayId, runStep });
    assert.equal(start.status, "RUNNING", JSON.stringify(start));
    const deadline = Date.now() + 250000;
    while (Date.now() < deadline) {
      await sleep(2000);
      const result = await api("ingest/status?executionArn=" + encodeURIComponent(start.executionArn));
      if (result.status === "RUNNING") continue;
      assert.equal(result.status, "SUCCEEDED", JSON.stringify(result));
      assert.equal(result.executionArn, start.executionArn);
      assert.equal(result.output?.status, "PUBLISHED", JSON.stringify(result.output));
      return { executionArn: result.executionArn, runTimeUtc: result.output.runTimeUtc };
    }
    throw new Error("Timed out waiting for execution");
  });
}

async function pollReceipt() {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await watch();
    if (current?.receipt) return current.receipt;
  }
  return undefined;
}

function flip(before, after) {
  if ((before.signal === "GO" && (after.signal === "CAUTION" || after.signal === "HOLD")) ||
      (before.signal === "CAUTION" && after.signal === "HOLD"))
    return "SIGNAL_DOWNGRADE";
  if ([2, 3].some(i => Math.round(after.checkpoints[i].snowfallCm * 100) -
      Math.round(before.checkpoints[i].snowfallCm * 100) >= 200))
    return "PORTAL_SNOW_INCREASE";
  return undefined;
}

await watch();
await trigger(1);
const second = await trigger(2);
let published = second;
let receipt = await pollReceipt();
if (!receipt) {
  published = await trigger(3);
  receipt = await pollReceipt();
}
assert.ok(receipt, "No guardian receipt after REPLAY steps 1-3");

const snapshot = await api("corridor/latest?" + new URLSearchParams({ mode: "REPLAY", replayId }));
const latest = snapshot.latest;
assert.ok(latest, "No published REPLAY head");
assert.equal(latest.windowDate, date);
assert.deepEqual(latest.windows.map(item => item.slot), [0, 1, 2, 3]);
const slot = latest.windows.findIndex(item => (item.windowId ?? item.id) === windowId);
assert.ok(slot >= 0, "corridor/latest is missing " + windowId);
const runs = snapshot.runs ?? [];
assert.ok(runs.length >= 2, "corridor/latest must return the current and prior runs");
const [afterRun, beforeRun] = runs;
assert.equal(afterRun.executionArn, published.executionArn);
assert.equal(afterRun.runTimeUtc, latest.runTimeUtc);
assert.equal(beforeRun.runTimeUtc, latest.previousRunTimeUtc);
const after = latest.windows[slot];
const before = beforeRun.windows?.[slot];
assert.ok(before, "Prior run is missing the watched slot");
assert.equal(before.windowId, windowId);
assert.equal(after.windowId, windowId);
assert.equal(afterRun.windows[slot].signal, after.signal);
const comparison = after.comparisonRuns ?? latest.comparisonRuns;
assert.ok(Array.isArray(comparison) && comparison.length >= 2);
assert.equal(comparison.at(-1).runTimeUtc, latest.runTimeUtc);
assert.equal(comparison.at(-2).runTimeUtc, beforeRun.runTimeUtc);

assert.equal(receipt.executionArn, published.executionArn);
assert.equal(receipt.executionArn, latest.executionArn);
const expectedReason = flip(before, after);
assert.ok(expectedReason, "Actual before/after do not satisfy a guardian trigger");
assert.equal(receipt.reason, expectedReason);
assert.equal(receipt.before, before.signal);
assert.equal(receipt.after, after.signal);
assert.notDeepEqual(receipt.before, receipt.after);
const alternativeSlot = latest.windows.slice(slot + 1).find(item => item.signal === "GO")?.slot ?? null;
assert.equal(receipt.alternativeSlot, alternativeSlot);

const actualStatuses = {
  latest: snapshot.status ?? latest.status ?? latest.signal,
  slots: latest.windows.map(item => item.signal),
  runs: runs.map(run => (run.windows ?? []).map(item => item.signal))
};
console.log(JSON.stringify({ replayId, receipt, actualStatuses }, null, 2));
