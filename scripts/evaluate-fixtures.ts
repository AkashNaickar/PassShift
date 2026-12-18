import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { evaluateRules, limits, RULES_VERSION } from "../packages/shared/src/decision";
import { computeCorridorDiff, type CorridorDiff } from "../packages/shared/src/diff";
import { windows } from "../packages/shared/src/driver";
import { REPLAY_DATE, replayTimes } from "../packages/shared/src/forecast";
import { replayRaw } from "../packages/shared/src/replay";
import { Snapshot } from "../packages/shared/src/schema";
import { computeSuite } from "../packages/shared/src/suite";
import { evaluateCorridorForVehicle, type VehicleProfile } from "../packages/shared/src/traveler";

const fixtureDir = "packages/shared/src/fixtures";
const note = "Archived fixtures only; no ground-truth road-closure labels";
const method = "Counts use vehicle × window × model-run evaluations. HOLD lead time is measured from the first model initialization issuing a HOLD to the start of its earliest affected crossing window in IST. Latest-only suppresses revision inputs. Sensitivity shifts the five corridor-1 snow cutoffs together while 2WD overlay thresholds stay fixed.";
const profiles: VehicleProfile[] = ["2WD", "4X4"];

function replaySteps(mode: "REPLAY" | "WHIPSAW") {
  const frames = replayTimes(mode).map((runTimeUtc, i) =>
    ({runTimeUtc, raw:replayRaw((i + 1) as 1 | 2 | 3, mode)}));
  return frames.flatMap((frame, i) => computeSuite(mode, frame, frames.slice(0, i), REPLAY_DATE).windows);
}

function replayCaptured(capture: { windows: { comparisonRuns: unknown[] }[] }) {
  return capture.windows.flatMap(({comparisonRuns}, slot) => {
    const runs = comparisonRuns.map(run => Snapshot.parse(run));
    if (runs.length === 0 || runs.some(run => run.mode !== "LIVE" || run.slot !== slot)) {
      throw new Error("Invalid captured LIVE window");
    }
    return runs.map((run, i) => computeCorridorDiff(run, runs.slice(0, i)));
  });
}

function summarize(name: string, days: CorridorDiff[]) {
  const windowDate = days[0]?.windowDate;
  if (!windowDate || days.some(day => day.windowDate !== windowDate)) throw new Error("Expected a single fixture date");
  const rows = days.flatMap(day => profiles.map(profile => ({day, profile,
    signal:evaluateCorridorForVehicle(day, profile).signal})));
  const firstHold = rows.filter(({signal}) => signal === "HOLD").sort((a, b) =>
    Date.parse(a.day.runTimeUtc) - Date.parse(b.day.runTimeUtc) || a.day.slot - b.day.slot)[0]?.day;
  const firstHoldLeadHours = firstHold ? (
    Date.parse(firstHold.windowDate + "T" + windows[firstHold.slot]!.time.split("–")[0] + ":00+05:30") -
    Date.parse(firstHold.runTimeUtc)
  ) / 3_600_000 : null;
  const divergentEvaluations = rows.filter(({day, profile, signal}) => {
    const metrics = {...day.metrics, maxSnowfallDeltaCm:0, tempDeltaC:0};
    const latest = evaluateRules(metrics);
    return evaluateCorridorForVehicle({...day, metrics, ...latest}, profile).signal !== signal;
  }).length;
  const sensitivity = [-0.5, 0, 0.5].map(offsetCm => {
    const thresholds = {...limits, flipCm:limits.flipCm + offsetCm, heavyCm:limits.heavyCm + offsetCm,
      combinedSnowCm:limits.combinedSnowCm + offsetCm, riseCm:limits.riseCm + offsetCm,
      advisoryCm:limits.advisoryCm + offsetCm};
    const signals = rows.map(({day, profile}) => evaluateCorridorForVehicle(
      {...day, ...evaluateRules(day.metrics, thresholds)}, profile).signal);
    return {offsetCm, changedEvaluations:signals.filter((signal, i) => signal !== rows[i]!.signal).length,
      holdEvaluations:signals.filter(signal => signal === "HOLD").length};
  });
  return {name, windowDate, firstHoldLeadHours, windowEvaluations:rows.length, divergentEvaluations, sensitivity};
}

const capture: { sourceUrl: string; capturedAtUtc: string; windows: { comparisonRuns: unknown[] }[] } =
  JSON.parse(await readFile(join(fixtureDir, "captured-live.json"), "utf8"));
if (capture.windows.length !== windows.length) throw new Error("Expected all captured LIVE windows");
const scenarios = [
  summarize("Flip", replaySteps("REPLAY")), summarize("Whipsaw", replaySteps("WHIPSAW")),
  {...summarize("Captured Live", replayCaptured(capture)), sourceUrl:capture.sourceUrl, capturedAtUtc:capture.capturedAtUtc}
];
const report = {rulesVersion:RULES_VERSION, note, method, scenarios};
const table = scenarios.map(s => "| " + s.name + " | " + s.windowDate + " | " +
  (s.firstHoldLeadHours ?? "None") + " | " + s.divergentEvaluations + "/" + s.windowEvaluations + " | " +
  s.sensitivity.map(row => row.changedEvaluations + " changed, " + row.holdEvaluations + " HOLD").join(" | ") + " |");
const markdown = [
  "# Archived fixture backtest", "", "*" + note + "*", "", method, "",
  "| Scenario | Crossing date (IST) | First HOLD lead (hours) | Latest-only divergence | −0.5 cm | Baseline | +0.5 cm |",
  "| --- | --- | ---: | ---: | --- | --- | --- |", ...table, "",
  "Captured LIVE at " + capture.capturedAtUtc + ". [Forecast source](" + capture.sourceUrl + ")", ""
].join("\n");

await mkdir("docs", {recursive:true});
await Promise.all([
  writeFile(join(fixtureDir, "backtest.json"), JSON.stringify(report, null, 2) + "\n"),
  writeFile("docs/fixture-backtest.md", markdown)
]);
