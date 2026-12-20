import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { crossingRows, cycleDates, dayAt, summarizeStudy } from "./decision-study";

const folder="docs/decision-study";
const manifest: {runs:{date:string;sha256:string}[]} = JSON.parse(await readFile(folder+"/manifest.json","utf8"));
if (manifest.runs.length!==cycleDates.length) throw new Error("Expected 30 runs");
const runs=await Promise.all(cycleDates.map(async (date,i)=>{
  const file=gunzipSync(await readFile(folder+"/archive/"+date+".json.gz"));
  const entry=manifest.runs[i]!;
  if (entry.date!==date || createHash("sha256").update(file).digest("hex")!==entry.sha256) {
    throw new Error("Invalid archived response for "+date);
  }
  return {time:date+"T00:00:00Z",raw:JSON.parse(file.toString("utf8")) as unknown};
}));
const rows=Array.from({length:runs.length-2},(_,i)=>crossingRows(dayAt(i+3),runs.slice(i,i+3))).flat();
const s=summarizeStudy(rows);
const reports: {date:string;event:string;publisher:string;url:string}[] =
  JSON.parse(await readFile(folder+"/road-reports.json","utf8"));
if (!reports.length || new Set(reports.map(r=>r.date)).size!==reports.length) throw new Error("Missing or duplicate road reports");
const roadDays=reports.map(report=>{
  const matches=rows.filter(row=>row.date===report.date && row.profile==="2WD").sort((a,b)=>a.slot-b.slot);
  if (!report.url.startsWith("https://") || !report.event || !report.publisher ||
      matches.length!==4 || matches.some((r,i)=>r.slot!==i || r.run.slice(0,10)>=report.date)) {
    throw new Error("Invalid report or missing prior forecast for "+report.date);
  }
  return {...report,run:matches[0]!.run,slots:matches.map(({town,passshift})=>({town,passshift}))};
});
const snowy=rows.filter(row=>row.profile==="2WD" && row.portalCm>=1);
const gaps=snowy.filter(row=>row.manaliCm===0);
const verdictGaps=(profile:string)=>{
  const go=rows.filter(row=>row.town==="GO" && row.profile===profile);
  return {total:go.length,caution:go.filter(r=>r.passshift==="CAUTION").length,
    hold:go.filter(r=>r.passshift==="HOLD").length,unchanged:go.filter(r=>r.passshift==="GO").length};
};
const blindSpots={
  snowy:snowy.length,days:new Set(gaps.map(row=>row.date)).size,
  cases:gaps.map(row=>{
    const other=rows.find(r=>r.profile==="4X4" && r.date===row.date && r.slot===row.slot)!;
    return {date:row.date,slot:row.slot,portalCm:row.portalCm,manaliCm:row.manaliCm,
      "2WD":{town:row.town,passshift:row.passshift},"4X4":{town:other.town,passshift:other.passshift}};
  }),
  "2WD":verdictGaps("2WD"),"4X4":verdictGaps("4X4")
};
const keys=Object.keys(rows[0]!) as (keyof typeof rows[number])[];
const csv=[keys.join(","),...rows.map(row=>keys.map(k=>row[k]??"").join(","))].join("\n")+"\n";
const labels={town:"Manali",endpoints:"Manali + Sissu",latest:"Latest portal forecast",passshift:"PassShift with revisions"};
const report=[
  "# Does the crossing recommendation change?", "",
  "From "+rows[0]!.date+" through "+rows.at(-1)!.date+", the study covers "+s.windows+" distinct crossing windows over "+s.days+" days. Applying both vehicle policies gives "+s.evaluations+" paired comparisons. These cases share weather and overlapping model cycles.",
  "",
  "**Weather comparison.** The separate [road report sample](road-reports.json) matches selected media reports of closures or 4×4 restrictions to the same local date for 2WD tourists. No assumptions are made about hours, unreported days, traction or crashes. See [method and exclusions](road-method.md).",
  "",
  "| Inputs | GO | CAUTION | HOLD | PassShift stricter | PassShift milder | GO to HOLD |",
  "|---|---:|---:|---:|---:|---:|---:|",
  ...s.counts.map(r=>"| "+[labels[r.key],r.go,r.caution,r.hold,r.stricter,r.milder,r.goToHold].join(" | ")+" |"),
  "",
  "The last three columns compare PassShift with the policy on that row. GO to HOLD is a subset of stricter cases.",
  "",
  "## Findings","",
  "- In "+s.dryTownSnowyPortal+" of "+s.windows+" windows Manali had zero forecast snow while at least one portal had 1 cm or more.",
  "- Of "+snowy.length+" windows with at least 1 cm at either portal, "+gaps.length+" had zero at Manali. These cluster on "+blindSpots.days+" dates. The 1 cm cutoff is the existing 2WD snow advisory threshold. This is a conditional frequency, not a weather service error rate.",
  ...(["2WD","4X4"] as const).map(profile=>{
    const g=blindSpots[profile];
    return "- "+profile+" had "+g.total+" GO verdicts under the Manali proxy. PassShift returned "+g.unchanged+" GO, "+g.caution+" CAUTION and "+g.hold+" HOLD on those same windows.";
  }),
  "- Revision history changed "+s.revised+" of "+s.evaluations+" verdicts and changed the primary explanation alone in "+s.reasonOnly+" more.",
  "- Switching between 2WD and 4Ã—4 changed "+s.vehicleChanges+" of "+s.windows+" verdicts.",
  "- In "+s.better+" of "+s.eligible+" non-GO cases with a later slot, a later window on the same day had a less restrictive forecast for that vehicle. HOLD to CAUTION counts.",
  "- "+s.everHeld+" cases reached HOLD at least once in the three sampled runs. Median time from first such model initialization to crossing start was "+(s.medianLeadHours===null?"unavailable":s.medianLeadHours+" hours")+". This includes subsequently reversed forecasts and ignores publication latency.",
  "- Lowering all five base snow thresholds by 0.5 cm changed "+s.lowerChanged+" verdicts. Raising them by 0.5 cm changed "+s.higherChanged+". The 2WD overlay stayed fixed.",
  "",
  "## Method","",
  "Each crossing uses the three preceding daily 00 UTC forecasts. Only the last supplies current conditions. The earlier two supply history at the Whipsaw replay cadence. Production Live runs every six hours. The rule engine compares the last two runs for changes. No later forecasts enter the decision.",
  "",
  "All four policies use "+s.rulesVersion+" and the same vehicle overlay. Manali alone and the two endpoints are controlled proxies using maximum snow and minimum air temperature at those locations. They do not represent another app. The latest portal policy uses the two actual tunnel portals. PassShift also checks revisions across all five locations.",
  "",
  "All 30 source runs are required. Missing, malformed or misaligned inputs stop generation. Each date contributes the four three-hour windows beginning at 05:30 IST. Run npm run evaluate:study offline to verify the source hashes and regenerate this report, the [case-level CSV](cases.csv) and the in-app summary.",
  "",
  "Source â€” [ECMWF IFS forecasts via Open-Meteo](https://open-meteo.com/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Manifest and source URLs](manifest.json). Raw responses are gzip-compressed. Window aggregates and verdicts are derived by PassShift.", ""
].join("\n");
await Promise.all([
  writeFile(folder+"/cases.csv",csv),writeFile(folder+"/README.md",report),
  writeFile("frontend/src/decision-study.json",JSON.stringify({...s,roadDays,blindSpots,from:rows[0]!.date,to:rows.at(-1)!.date},null,2)+"\n")
]);
console.log(s);
