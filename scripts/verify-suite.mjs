// Run after verify-gate.mjs. Never log the signed playback URLs.
import assert from "node:assert/strict";
import { checkComparison } from "./check-checkpoints.mjs";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
const base = process.argv[2]?.replace(/\/$/,"");
assert.ok(base,"Supply the stack API URL");
async function get(path) {
  const res = await fetch(base+"/v1/"+path,{signal:AbortSignal.timeout(20000)});
  assert.ok(res.ok,path+" HTTP "+res.status);
  return res.json();
}
for (const mode of ["LIVE","REPLAY","WHIPSAW"]) {
  const { latest } = await get("corridor/latest?mode="+mode);
  assert.equal(latest.windows.length,4);
  for (const window of latest.windows) {
    assert.equal(window.checkpoints.length,5);
    assert.equal(window.comparisonRuns.length,3);
    for (const row of window.checkpoints) {
      assert.equal(row.hours.length,3);
      assert.ok(row.hours.every(h=>Number.isFinite(h.gust)));
    }
  }
  const snapshot = await get("artifact?key="+encodeURIComponent(latest.s3RawKey));
  const diff = await get("artifact?key="+encodeURIComponent(latest.s3DiffKey));
  assert.equal(snapshot.length,5);
  assert.equal(diff.windows.length,4);
  diff.windows.forEach((window,i) => checkComparison(window,latest.windows[i]));
  console.log(mode,latest.windowDate,"3 cycles × 5 checkpoints × 4 windows",latest.windows.map(w=>w.signal));
}
for (const lang of ["hi","en"]) {
  const path = "brief/audio?mode=REPLAY&lang="+lang;
  const first = await get(path);
  const second = await get(path);
  assert.ok(second.cacheHit);
  assert.equal(first.scriptText,second.scriptText);
  assert.equal(first.s3Key,second.s3Key);
  assert.ok(first.s3Key.includes("/0530-0830/"+lang+"/"));
  assert.match(first.s3Key,/\/[a-f0-9]{64}\.mp3$/);
  let digest;
  for (const {audioUrl} of [first,second]) {
    const response = await fetch(audioUrl,{signal:AbortSignal.timeout(15000)});
    assert.equal(response.status,200);
    assert.equal(response.headers.get("content-type"),"audio/mpeg");
    const data = Buffer.from(await response.arrayBuffer());
    assert.ok(data.length>5000 && (data[0]===255 || data.toString("ascii",0,3)==="ID3"));
    const checksum = createHash("sha256").update(data).digest("hex");
    if (digest) assert.equal(checksum,digest);
    digest = checksum;
  }
  console.log(lang, "cacheHit",first.cacheHit,"→",second.cacheHit,"matching MP3 bytes",first.s3Key);
  // A cold Hindi synthesis starts the shared per-IP Polly cooldown.
  if (lang === "hi" && !first.cacheHit) await sleep(5000);
}
