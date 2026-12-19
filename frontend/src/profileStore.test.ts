import { describe, expect, it, vi } from "vitest";
import { emptyProfile, guestKey, importGuest, parseProfile, readGuest, syncEdits, tripId, writeGuest } from "./profileStore";
import type { TripSelection } from "./tripContext";
const selection: TripSelection = {mode:"LIVE",date:"2026-12-20",slot:1,vehicle:"2WD",direction:"MANALI_TO_SISSU"};
const saved = {id:tripId(selection),name:"Crossing",selection,status:"saved" as const,savedAt:"2026-12-19T01:00:00Z"};
describe("guest profile", () => {
  it("persists valid data and tolerates invalid/unavailable storage", () => {
    let raw = "";
    const storage = {setItem:(key:string,value:string)=>{expect(key).toBe(guestKey);raw=value;},getItem:()=>raw};
    const profile = {...emptyProfile(), preferences:{language:"hi" as const,selection},trips:[saved]};
    expect(writeGuest(storage,profile)).toBe(true);
    expect(readGuest(storage)).toEqual(profile);
    raw = "{";
    expect(readGuest(storage)).toEqual(emptyProfile());
    expect(writeGuest({setItem:()=>{throw Error();}},profile)).toBe(false);
    expect(readGuest({getItem:()=>{throw Error();}})).toEqual(emptyProfile());
  });
  it("validates saved values", () => {
    expect(parseProfile({preferences:{language:"x",selection:{...selection,slot:5}},trips:[saved,{...saved,selection:{...selection,date:"2026-02-31"}}]}))
      .toEqual({...emptyProfile(),trips:[saved]});
  });
  it("imports once, preserves existing account choices and does not activate guest alerts", () => {
    const guest = {...emptyProfile(),preferences:{language:"hi" as const,vehicle:"2WD" as const},trips:[saved,saved],alerts:[{id:"a",tripId:saved.id,leg:"outbound" as const,status:"active" as const,consent:true}]};
    const remote = {...emptyProfile(),preferences:{language:"en" as const}};
    const imported = importGuest(remote,guest);
    expect(imported.preferences).toEqual({language:"en",vehicle:"2WD"});
    expect(imported.trips).toEqual([saved]);
    expect(imported.alerts).toEqual([]);
    expect(importGuest(imported,guest)).toEqual(imported);
  });
});
describe("account synchronization", () => {
  it("reapplies a local edit against a concurrent server write", async () => {
    const remote = {...emptyProfile(),trips:[saved]};
    const load = vi.fn().mockResolvedValueOnce({version:1,profile:emptyProfile()}).mockResolvedValueOnce({version:2,profile:remote});
    const save = vi.fn().mockRejectedValueOnce(new Error("conflict")).mockImplementation(async (version,profile)=>({version:version+1,profile}));
    const result = await syncEdits([profile=>({...profile,preferences:{language:"hi"}})],load,save,()=>true);
    expect(result).toEqual({...remote,preferences:{language:"hi"}});
    expect(save).toHaveBeenLastCalledWith(2,result);
  });
  it("does not persist a delayed read after the account changes", async () => {
    let active = true;
    const save = vi.fn();
    const result = await syncEdits([],async()=>{active=false;return {version:0,profile:emptyProfile()};},save,()=>active);
    expect(result).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });
});
