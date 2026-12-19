import { describe, expect, it } from "vitest";
import { computeSuite, replayTimes } from "@passshift/shared";
import { replayRaw } from "@passshift/shared/replay";
import { buildDriverBrief } from "@passshift/shared/driver";
import { driverContent } from "./driverContent";
import { journey } from "./journey";
import type { Head } from "./api";
import type { TripSelection } from "./tripContext";

const frames = replayTimes("REPLAY").map((runTimeUtc,i)=>({runTimeUtc,raw:replayRaw((i+1) as 1|2|3)}));
const legs = computeSuite("REPLAY",frames[2]!,frames.slice(0,2)).windows;
const base = legs[0]!;
const head: Head = {...base,windows:legs,isStale:false,staleReason:null,lastAttemptUtc:base.runTimeUtc,publishedAtUtc:base.runTimeUtc,
  executionArn:"test",s3RawKey:"test",s3DiffKey:"test"};
const selection: TripSelection = {mode:"REPLAY",date:base.windowDate,slot:0,vehicle:"2WD",direction:"SISSU_TO_MANALI"};

describe("driver brief",()=>{
  it("retains the forward script exactly when recorded audio is supported",()=>{
    const result = driverContent(head,base,journey("MANALI_TO_SISSU"),"2WD","hi");
    expect(result.audioSupported).toBe(true);
    expect(result.script).toBe(buildDriverBrief(base,"hi","2WD"));
  });
  it("reverses Hindi route, checkpoint order and return line and disables incompatible audio",()=>{
    const result = driverContent(head,base,journey("SISSU_TO_MANALI"),"2WD","hi",
      {...selection,returnDate:base.windowDate,returnSlot:3},head);
    expect(result.script).toContain("सिस्सू से मनाली");
    expect(result.share).toContain("सिस्सू → मनाली");
    expect(result.share).toContain("वापसी · मनाली → सिस्सू");
    expect(result.share.indexOf("सिस्सू 0.00 सेंटीमीटर")).toBeLessThan(result.share.indexOf("मनाली 0.00 सेंटीमीटर"));
    expect(result.audioSupported).toBe(false);
    expect(result.share).toContain(head.publishedAtUtc);
  });
  it("withholds stale or mismatched forecast payloads and flags unavailable return data",()=>{
    const trip = journey(selection.direction);
    expect(driverContent({...head,isStale:true},base,trip,"2WD","en",selection).share).toBe("");
    expect(driverContent(head,base,trip,"2WD","en",{...selection,slot:1}).available).toBe(false);
    expect(driverContent(head,base,trip,"2WD","en",{...selection,returnDate:base.windowDate,returnSlot:3}).share)
      .toContain("Forecast unverified");
  });
});
