import { computeCorridorDiff, digestWeb, normalize, rawKey, windows, type CorridorDiff, type Mode, type Trigger, type VehicleProfile } from "@passshift/shared";

export interface WindowDecision extends CorridorDiff {
  decisionDigest?:string;
  inputDigest?:string;
  windowId?:string;
  sources?:{runTimeUtc:string;key:string}[];
}
export interface Head extends WindowDecision {
  windows: WindowDecision[];
  runEvaluations?: {runTimeUtc:string; windows:Pick<WindowDecision,"signal"|"reason"|"metrics"|"verdictText"|"windowId">[]}[];
  originalDiffKey?:string;
  isStale: boolean;
  staleReason: string | null;
  lastAttemptUtc: string;
  publishedAtUtc: string;
  executionArn: string;
  s3RawKey: string;
  s3DiffKey: string;
}
export interface StepTiming {
  name: string;
  durationMs: number;
}
export interface Execution {
  executionArn: string;
  status: string;
  steps: string[];
  stepTimings?: StepTiming[];
  failures?: string[];
  output: { status: string; errorCode?: string; attemptedRunTimeUtc?: string; currentRunTimeUtc?: string } | null;
}
export type Input = Pick<Trigger, "mode"> & Partial<Trigger>;
const base = import.meta.env.PROD ? "" : (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
export const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function call<T>(path: string, input?: object): Promise<T> {
  const init: RequestInit = input ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input)
  } : {};
  const res = await fetch(base + "/v1/" + path, { ...init, signal: AbortSignal.timeout(12000) });
  if (res.status === 409) throw new Error("Forecast changed. Refresh to inspect the new run.");
  if (res.status === 429 && path.startsWith("brief/audio?")) {
    throw Object.assign(new Error("Please wait 5 seconds before switching audio."), { status: res.status });
  }
  if (!res.ok) throw new Error(res.status === 429 ? "The demo is busy. Try again in a moment." :
    "Request failed (HTTP " + res.status + "). Try again.");
  return res.json();
}

export async function read(mode: Mode, replayId?: string, date?:string) {
  const query = new URLSearchParams({ mode });
  if (replayId) query.set("replayId", replayId);
  if (date) query.set("date",date);
  const { latest } = await call<{latest: Head | null}>((date ? "corridor?" : "corridor/latest?") + query);
  if (latest && latest.mode !== mode) throw new Error("Unexpected forecast mode");
  return latest;
}

export const status = (arn: string) => call<Execution>("ingest/status?executionArn=" + encodeURIComponent(arn));

export function artifact(key: string) {
  return call<unknown>("artifact?" + new URLSearchParams({key}));
}

function publishedQuery(head:Head, replayId?:string, dated?:boolean) {
  const query = new URLSearchParams({mode:head.mode,runTimeUtc:head.runTimeUtc});
  if (replayId) query.set("replayId",replayId);
  if (head.mode==="LIVE" && dated) query.set("date",head.windowDate);
  return query;
}

export async function verifyArchive(head:Head, active:WindowDecision, replayId?:string, dated?:boolean) {
  const query = publishedQuery(head,replayId,dated);
  query.set("kind","diff");
  const response = await call<{key:string;artifact:{windows:WindowDecision[]}}>("corridor/artifact?"+query);
  const stored = response.artifact.windows[active.slot];
  if (response.key !== head.s3DiffKey || !stored?.decisionDigest || !stored.sources || !stored.windowId)
    throw new Error("Sealed publication evidence is unavailable.");
  const references = active.comparisonRuns.map(run=>({runTimeUtc:run.runTimeUtc,key:rawKey(run.mode,run.runTimeUtc)}));
  const runs = await Promise.all(references.map(async ref=>normalize(await artifact(ref.key),head.mode,ref.runTimeUtc,active.windowDate,active.slot)));
  const windowId = windows[active.slot]!.id;
  const {decisionDigest, inputDigest, sources, windowId: storedId, ...storedWindow} = stored;
  const legacy = !("rulesVersion" in storedWindow) &&
    storedWindow.comparisonRuns.length > 0 &&
    storedWindow.comparisonRuns.every(run => run.checkpoints.every(point => !("modelGrid" in point)));
  // Evidence sealed before additive schema fields existed must be re-evaluated
  // in its archived shape; mixed shapes remain strict mismatches.
  const localRuns = legacy ? runs.map(run => ({
    ...run,
    checkpoints: run.checkpoints.map(point => {
      const archivedPoint = { ...point };
      Reflect.deleteProperty(archivedPoint, "modelGrid");
      return archivedPoint;
    }) as typeof run.checkpoints
  })) : runs;
  const latest = localRuns.at(-1);
  if (!latest) throw new Error("No raw snapshots are available for this decision.");
  const localWindow = computeCorridorDiff(latest, localRuns.slice(0, -1));
  if (legacy) delete (localWindow as {rulesVersion?:string}).rulesVersion;
  const localInput = await digestWeb({windowId,sources:references,runs:localRuns});
  const archiveInput = await digestWeb({windowId:storedId,sources,runs:storedWindow.comparisonRuns});
  const [local, archive] = await Promise.all([
    digestWeb({inputDigest:localInput,window:localWindow}),
    digestWeb({inputDigest:archiveInput,window:storedWindow})
  ]);
  return {local,archive,match:local === archive && archive === decisionDigest &&
    archive === active.decisionDigest && archiveInput === inputDigest && localInput === active.inputDigest};
}

export interface WatchResult {
  status: string;
  watchId?: string;
  source?: string;
  localFixture?: boolean;
  emailSent?: boolean;
  message?: string;
}
export interface WatchInput {
  mode:"LIVE"|"REPLAY";
  date:string;
  window:string;
  preDeparture:true;
  channel:"test"|"email";
  email?:string;
  replayId?:string;
  vehicle?:VehicleProfile;
  direction?:"MANALI_TO_SISSU"|"SISSU_TO_MANALI";
  leg?:"outbound"|"return";
  returnDate?:string;
  returnWindow?:string;
}
export function watchWindow(input:WatchInput) {
  return call<WatchResult>("watches",input);
}

export async function race(input:Input, progress:(states:Execution[])=>void) {
  const start = await call<{executions:{executionArn:string;status:string}[]}>("ingest/trigger",{...input,race:true});
  if (start.executions.length!==2 || start.executions.some(run=>run.status==="START_UNCONFIRMED"))
    throw new Error("Both executions could not be confirmed.");
  progress(start.executions.map(run=>({...run,steps:[],output:null})));
  const until = Date.now()+250000;
  while (Date.now()<until) {
    await wait(1100);
    const query = new URLSearchParams({
      executionArn:start.executions[0]!.executionArn,peerExecutionArn:start.executions[1]!.executionArn
    });
    const state = await call<{status:string;executions:Execution[]}>("ingest/status?"+query);
    progress(state.executions);
    if (state.status === "COMPLETE") return state.executions;
  }
  throw new Error("Concurrent execution status timed out.");
}

export interface AudioResult {
  audioUrl: string;
  cacheHit: boolean;
  s3Key: string;
  scriptText: string;
}
export function audio(head: Head, window: string, lang: string, vehicle:VehicleProfile, replayId?: string, dated?:boolean) {
  const query = publishedQuery(head,replayId,dated);
  for (const [key,value] of Object.entries({window,lang,vehicle})) query.set(key,value);
  if (head.decisionDigest) query.set("decisionDigest",head.decisionDigest);
  if (replayId) query.set("replayId", replayId);
  return call<AudioResult>("brief/audio?" + query);
}

export async function execute(input: Input, progress: (state: Execution) => void) {
  const start = await call<{executionArn: string}>("ingest/trigger", input);
  progress({ ...start, status: "RUNNING", steps: [], output: null });
  const until = Date.now() + 250000;
  while (Date.now() < until) {
    await wait(1100);
    const state = await status(start.executionArn);
    progress(state);
    if (state.status === "RUNNING") continue;
    if (state.status !== "SUCCEEDED" || !state.output) throw new Error("AWS execution " + state.status);
    if (state.output.status === "UNAVAILABLE") throw new Error("No verified forecast is available yet.");
    if (state.output.status === "REPLAY_STEP_REQUIRED") throw new Error("Restart the replay from 12Z.");
    return state.output;
  }
  throw new Error("Execution status timed out. Refresh to check the last published forecast.");
}
