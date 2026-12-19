import { describe, expect, it } from "vitest";
import { lowDataSummary } from "./offline";
import { journey } from "./journey";
import type { TripContext, TripSelection } from "./tripContext";
import type { Corridor } from "./useCorridor";

const selection: TripSelection = {mode:"LIVE",date:"2026-12-20",slot:0,vehicle:"2WD",direction:"MANALI_TO_SISSU"};
const leg = {mode:"LIVE",windowDate:selection.date,slot:0,signal:"GO"};
const head = {...leg,isStale:false,publishedAtUtc:"2026-12-19T18:00:00Z",windows:[leg]};
const model = {head,now:Date.parse("2026-12-19T20:00:00Z"),elapsed:false,busy:"",error:""} as unknown as Corridor;
const context: Pick<TripContext,"model"|"trip"|"selection"|"preview"> = {model,trip:journey(selection.direction),selection,preview:false};

describe("low-data forecast summary",()=>{
  it("shows the verified route, publication and selected window while connected",()=>{
    const summary=lowDataSummary(context,false);
    expect(summary).toMatchObject({route:"Manali → Sissu",verdict:"GO",publishedAt:head.publishedAtUtc});
    expect(summary.windows[0]).toMatchObject({selected:true,verdict:"GO"});
  });

  it("suppresses every crossing verdict immediately when disconnected",()=>{
    const summary=lowDataSummary(context,true);
    expect(summary.verdict).toBe("Unverified");
    expect(summary.windows.every(window=>window.verdict==="Unverified")).toBe(true);
  });

  it("suppresses a previously loaded verdict after a failed request or preview",()=>{
    expect(lowDataSummary({...context,model:{...model,error:"Unable to read"}},false).verdict).toBe("Unverified");
    expect(lowDataSummary({...context,preview:true},false).verdict).toBe("Unverified");
  });
});
