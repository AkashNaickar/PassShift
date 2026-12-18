import { afterEach, describe, expect, it, vi } from "vitest";
import { computeSuite, REPLAY_TIMES, rawKey } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";
import { sealSuite } from "../../backend/src/lib/evidence";
import { verifyArchive, type Head } from "./api";

const frames=REPLAY_TIMES.map((runTimeUtc,i)=>({runTimeUtc,raw:replayRaw((i+1) as 1|2|3)}));
const suite=computeSuite("REPLAY",frames[2]!,frames.slice(0,2));
const sealed=sealSuite(suite);
const activeSealed=sealed.windows[0]!;
const head={...suite,windows:sealed.windows,s3DiffKey:"diffs/REPLAY/head.json"} as Head;

function serve(artifactOverride=activeSealed,key=head.s3DiffKey) {
  vi.stubGlobal("fetch",vi.fn(async (input:RequestInfo|URL)=>{
    const url=new URL(String(input),"http://local");
    if(url.pathname.endsWith("corridor/artifact")) return Response.json({key,artifact:{windows:[artifactOverride]}});
    const raw=frames.find(frame=>rawKey("REPLAY",frame.runTimeUtc)===url.searchParams.get("key"));
    if(!raw) return new Response("missing",{status:404});
    return Response.json(raw.raw);
  }));
}
afterEach(()=>vi.unstubAllGlobals());

describe("archive verification",()=>{
  it("matches sealed published evidence against fetched raw snapshots",async()=>{
    serve();
    await expect(verifyArchive(head,activeSealed)).resolves.toMatchObject({match:true});
  });
  it("rejects altered sealed checkpoints",async()=>{
    const tampered=structuredClone(activeSealed);
    tampered.checkpoints[0]!.snowfallCm+=1;
    serve(tampered);
    await expect(verifyArchive(head,activeSealed)).resolves.toMatchObject({match:false});
  });
  it("refuses evidence under a mismatched publication key",async()=>{
    serve(activeSealed,"diffs/REPLAY/other.json");
    await expect(verifyArchive(head,activeSealed)).rejects.toThrow("Sealed publication evidence is unavailable");
  });
});
