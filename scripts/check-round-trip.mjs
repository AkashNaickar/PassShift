// Run with node scripts/check-round-trip.mjs <ApiBaseUrl>. Read-only.
import assert from "node:assert/strict";
import { build } from "esbuild";
const base = new URL(process.argv[2]);
const result = await build({
  stdin: {contents: 'export { planPairs } from "./frontend/src/plannerOptions"; export { evaluateCorridorForVehicle } from "@passshift/shared/traveler";',resolveDir:process.cwd()},
  platform:"node",format:"esm",bundle:true,write:false
});
const { planPairs,evaluateCorridorForVehicle } = await import("data:text/javascript;base64,"+Buffer.from(result.outputFiles[0].contents).toString("base64"));
const now=Date.now();
for (let offset=0;offset<3;offset++) {
  const date=new Date(now+19800000+offset*86400000).toISOString().slice(0,10);
  const response=await fetch(new URL("/v1/corridor?mode=LIVE&date="+date,base),{signal:AbortSignal.timeout(12000)});
  assert.equal(response.status,200);
  const {latest}=await response.json();
  assert.equal(latest.windowDate,date);
  assert.equal(latest.windows.length,4);
  for (const vehicle of ["2WD","4X4"]) {
    const legs=latest.windows.map(w=>({...w,...evaluateCorridorForVehicle(w,vehicle)}));
    const {recommended:p,pairs}=planPairs(legs,now,latest.isStale,0,0);
    assert.equal(Boolean(p),pairs.some(pair=>!pair.trap));
    if(p) {
      assert.ok(!p.trap && !latest.isStale && p.out.slot<p.back.slot);
      assert.equal(p.out.runTimeUtc,p.back.runTimeUtc);
      assert.ok([p.out,p.back].every(w=>w.signal!=="HOLD" && w.windowDate===date));
    }
    assert.equal(planPairs(legs,now,true,0,0).recommended,undefined);
    assert.equal(planPairs(legs,now,false,0,3,4).recommended,undefined);
    console.log(date,vehicle,p?[p.out.slot,p.back.slot,p.out.signal,p.back.signal].join(" "):"no eligible pair");
  }
}
