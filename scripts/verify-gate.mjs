// After npm run sam:build, omit the URL for a local bundle and real Open-Meteo check.
// Supply ApiBaseUrl to verify LIVE and seed canonical REPLAY. Add --proof for isolated faults.
import assert from "node:assert/strict";
import { checkComparison, checkSnapshot } from "./check-checkpoints.mjs";
import { createRequire } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";

const require = createRequire(import.meta.url);
const base = process.argv[2]?.replace(/\/$/, "");
const handlers = {};
for (const name of ["FetchForecast", "ArchiveSnapshot", "ComputeAndPublish", "MarkStaleLkg", "Api", "AlertEvaluator"]) {
  const file = name[0].toLowerCase() + name.slice(1);
  const bundle = require("../.aws-sam/build/" + name + "Function/" + file + ".js");
  assert.equal(typeof bundle.handler, "function", file + " handler export");
  handlers[name] = bundle.handler;
}
console.log("Loaded all six SAM bundles");

for (const request of [1, 2, 3].map(runStep => ({ mode: "REPLAY", runStep })).concat([{ mode: "LIVE" }])) {
  const result = await handlers.FetchForecast({
    request, startedAt: new Date().toISOString(), executionArn: "local-gate"
  });
  assert.equal(result.status, "FETCHED");
  assert.equal(result.raw.length, 5);
  assert.ok(result.raw.every(p => p.hourly.time[0] === result.runTimeUtc.slice(0, 16)));
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 256 * 1024, "Step Functions payload too large");
}

async function api(path, options = {}) {
  const response = await fetch(base + "/v1/" + path, {
    ...options, signal: AbortSignal.timeout(12000)
  });
  assert.ok(response.ok, path + " HTTP " + response.status);
  return response.json();
}

async function trigger(input) {
  const start = await api("ingest/trigger", {
    method: "POST", body: JSON.stringify(input),
    headers: { "content-type": "application/json" }
  });
  assert.equal(start.status, "RUNNING");
  console.log("Started", start.executionArn);
  const deadline = Date.now() + 250000;
  while (Date.now() < deadline) {
    await sleep(2000);
    const result = await api("ingest/status?executionArn=" + encodeURIComponent(start.executionArn));
    if (result.status === "RUNNING") continue;
    assert.equal(result.status, "SUCCEEDED", JSON.stringify(result));
    if (input.injectFault === "429") {
      assert.deepEqual(result.failures, Array(3).fill("UpstreamRateLimitError"));
      console.log("Verified 3 rate-limit failures in Step Functions history");
    }
    console.log(result.steps.join(" -> "), result.output.status, result.output.errorCode ?? "");
    return result.output;
  }
  throw new Error("Timed out waiting for execution");
}

async function checkArtifacts(scope, head) {
  for (const kind of ["snapshot", "diff"]) {
    const query = new URLSearchParams({ ...scope, kind, runTimeUtc: head.runTimeUtc });
    const { key, artifact } = await api("corridor/artifact?" + query);
    if (kind === "snapshot") {
      assert.equal(key, head.s3RawKey);
      assert.equal(artifact.length, 5);
      for (const [i, reading] of head.checkpoints.entries()) {
        const raw = artifact[i];
        const first = raw.hourly.time.indexOf(head.windowDate + "T01:00");
        assert.ok(first >= 0);
        assert.deepEqual(reading.grid, [raw.latitude, raw.longitude]);
        assert.deepEqual(reading.hours.map(h => h.snow), raw.hourly.snowfall.slice(first, first + 3));
      }
    } else {
      assert.equal(key, head.s3DiffKey);
      checkSnapshot(artifact, head);
      assert.deepEqual(artifact.comparisonRuns, artifact.windows[0].comparisonRuns);
      assert.deepEqual(artifact.checkpoints, artifact.windows[0].checkpoints);
      assert.equal(artifact.windows.length,4);
      assert.equal(head.windows.length,4);
      artifact.windows.forEach((window,i) => checkComparison(window,head.windows[i]));
      assert.deepEqual(head.comparisonRuns, head.windows[0].comparisonRuns);
      assert.deepEqual(head.checkpoints, head.windows[0].checkpoints);
      assert.equal(artifact.reason, head.reason);
    }
  }
  console.log("S3 snapshot and diff match", scope.mode, head.runTimeUtc);
}

async function smokeTest() {
    const output = await trigger({ mode: "LIVE" });
    assert.ok(["PUBLISHED", "BACKFILLED", "REJECTED_OUT_OF_ORDER"].includes(output.status), JSON.stringify(output));
    const { latest, runs } = await api("corridor/latest?mode=LIVE");
    assert.ok(latest && !latest.isStale && latest.runTimeUtc >= output.runTimeUtc);
    assert.equal(latest.checkpoints.length, 5);
    assert.equal(latest.comparisonRuns.length, 3);
    assert.deepEqual(latest.comparisonRuns.map(r => r.runTimeUtc), runs.map(r => r.runTimeUtc).reverse());
    for (const [i, r] of latest.comparisonRuns.entries()) {
      assert.equal(Date.parse(latest.runTimeUtc) - Date.parse(r.runTimeUtc), (2-i)*21600000);
      assert.equal(r.windowDate, latest.windowDate);
      assert.equal(r.checkpoints[4].id, "sissu");
    }
    assert.equal(latest.windows.length, 4);
    for (const w of latest.windows) {
      assert.deepEqual(w.comparisonRuns.map(r => r.runTimeUtc), latest.comparisonRuns.map(r => r.runTimeUtc));
      for (const run of w.comparisonRuns) {
        assert.equal(run.windowDate, latest.windowDate);
        assert.equal(run.checkpoints.length, 5);
        for (const point of run.checkpoints) {
          assert.equal(point.hours.length, 3);
          assert.ok(point.hours.every(h => [h.air, h.snow, h.gust].every(Number.isFinite)));
        }
      }
      assert.ok(w.checkpoints.every(p => Number.isFinite(p.snowfallDeltaCm) && Number.isFinite(p.snowfallChangeCm)));
      const shift = w.metrics.maxSnowfallDeltaCm >= 1 || Math.abs(w.metrics.tempDeltaC) >= 3;
      assert.equal(w.reason === "SHIFTING", w.signal === "CAUTION" && shift);
    }
    console.log("Verified 3 cycles x 5 checkpoints x 12 hours, finite deltas and SHIFTING thresholds");
    console.log("Consecutive LIVE runs", latest.comparisonRuns.map(r => r.runTimeUtc), latest.reason);
    assert.equal(latest.runTimeUtc, runs[0].runTimeUtc);
    assert.equal(latest.s3RawKey, "snapshots/LIVE/suite/" + latest.runTimeUtc + ".json");
    assert.ok(latest.s3DiffKey.startsWith("diffs/LIVE/suite/" + latest.runTimeUtc));
    const history = await api("corridor/history?mode=LIVE&limit=10");
    assert.ok(history.runs.some(r => r.runTimeUtc === latest.runTimeUtc));
    console.log(output.status, latest.runTimeUtc, latest.signal, latest.s3RawKey);
    await checkArtifacts({ mode: "LIVE" }, latest);
}

async function replay(proof, mode = "REPLAY", isolated=proof) {
  const request = isolated ? { mode, replayId: crypto.randomUUID() } : { mode };
  const latest = async () => (await api("corridor/latest?" + new URLSearchParams(request))).latest;
  const snow = mode === "WHIPSAW" ? [5.11, 1.68, 4.90] : [0.28, 4.27, 5.11];
  const existing = await latest();
  if (isolated) assert.equal(existing, null);
  for (let runStep = 1; runStep <= 3; runStep++) {
    if (runStep <= (existing?.comparisonRuns.length ?? 0)) continue;
    const output = await trigger({ ...request, runStep });
    assert.equal(output.status, "PUBLISHED");
    const head = await latest();
    assert.equal(head.checkpoints[0].snowfallCm, 0);
    assert.equal(head.checkpoints[2].snowfallCm, snow[runStep - 1]);
    assert.equal(head.isStale, false);
    console.log(head.runTimeUtc, head.signal, head.checkpoints[2].snowfallCm, "cm");
    if (proof && runStep === 2) {
      const stale = await trigger({ ...request, injectFault: "429" });
      assert.equal(stale.status, "STALE_LKG");
      const preserved = await latest();
      assert.equal(preserved.isStale, true);
      assert.equal(preserved.reason, head.reason);
      assert.equal(preserved.decisionDigest,head.decisionDigest);
      assert.equal(preserved.staleReason, "429");
      assert.equal(preserved.signal, head.signal);
      assert.deepEqual(preserved.checkpoints, head.checkpoints);
    }
  }
  const final = await latest();
  await checkArtifacts(request, final);
  if (isolated) {
    assert.ok(final.s3DiffKey.startsWith(`diffs/replay-sessions/${request.replayId}/${mode}/`));
    const diff = await api("artifact?" + new URLSearchParams({ key: final.s3DiffKey }));
    assert.equal(diff.windows[0].decisionDigest, final.windows[0].decisionDigest);
  }
  for (const w of final.windows) {
    assert.match(w.decisionDigest,/^[a-f0-9]{64}$/);
    const report = await api("corridor/artifact?"+new URLSearchParams({
      ...request,kind:"diff",runTimeUtc:final.runTimeUtc,window:w.windowId
    }));
    assert.equal(report.verification,"MATCH");
    assert.equal(report.decisionDigest,w.decisionDigest);
  }
  assert.equal(final.signal, "HOLD");
  assert.equal(final.checkpoints[2].snowfallChangeCm, mode === "WHIPSAW" ? -0.21 : 4.83);
  if (proof) {
    const rejected = await trigger({ ...request, simulateOutOfOrder: true });
    assert.equal(rejected.status, "REJECTED_OUT_OF_ORDER");
    assert.equal(rejected.errorCode, "ConditionalCheckFailedException");
    assert.deepEqual(await latest(), final);
    const canonical = (await api("corridor/latest?mode=REPLAY")).latest;
    assert.notEqual(canonical.executionArn, final.executionArn);
  }
  console.log(isolated ? "Isolated replay verified" : "Canonical replay ready", final.verdictText);
  return final;
}

// Explicit migration only. Never touch LIVE or overwrite previous evidence.
async function migrate() {
  const baseline = new Map();
  for (const mode of ["REPLAY","WHIPSAW"]) {
    const arns = new Set();
    for (let i=0;i<3;i++) {
      const verified = await replay(i===0 && mode==="REPLAY",mode,true);
      arns.add(verified.executionArn);
      const ids = verified.windows.map(w=>w.decisionDigest);
      if (i===0) baseline.set(mode,ids);
      else assert.deepEqual(ids,baseline.get(mode));
      console.log(mode,verified.executionArn.split(":").at(-1),ids[0]);
    }
    assert.equal(arns.size,3);
    console.log(mode,"three independent executions matched all four windows");
  }
  for (const [mode,ids] of baseline) {
    const before = (await api("corridor/latest?mode="+mode)).latest;
    if (before?.decisionDigest!==ids[0]) {
      for (const runStep of [1,2,3]) {
        const output = await trigger({mode,runStep});
        assert.ok(["PUBLISHED","REJECTED_OUT_OF_ORDER"].includes(output.status));
        if (runStep<3 && before) {
          const active=(await api("corridor/latest?mode="+mode)).latest;
          assert.equal(active.s3DiffKey,before.s3DiffKey,"partial migration exposed");
        }
      }
    }
    const current = await replay(false,mode);
    assert.deepEqual(current.windows.map(w=>w.decisionDigest),ids);
    if (before && !before.decisionDigest) assert.equal(current.originalDiffKey,before.s3DiffKey);
    console.log(mode,"current publication",current.executionArn.split(":").at(-1),current.s3DiffKey);
  }
}

if (base && process.argv.includes("--migrate-replays")) {
  await migrate();
} else if (base) {
  await smokeTest();
  await replay(false);
  await replay(false, "WHIPSAW");
  if (process.argv.includes("--proof")) await replay(true);
}
else console.log("Local gate passed. No API URL supplied, deployed checks skipped.");
