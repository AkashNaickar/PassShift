import { describe, expect, it } from "vitest";
import { horizonDates } from "./history";

describe("three-day live horizon",()=>{
  it("uses IST dates and rolls over at local midnight",()=>{
    expect(horizonDates(Date.UTC(2026,11,18,17,59))).toEqual(["2026-12-18","2026-12-19","2026-12-20"]);
    expect(horizonDates(Date.UTC(2026,11,18,18,30))).toEqual(["2026-12-19","2026-12-20","2026-12-21"]);
  });
});
