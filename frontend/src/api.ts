import type { CorridorDiff, Mode, Trigger, VehicleProfile } from "@passshift/shared";

export interface WindowDecision extends CorridorDiff {
  decisionDigest?:string;
  inputDigest?:string;
}
export interface Head extends WindowDecision {
  windows: WindowDecision[];
  originalDiffKey?:string;
  isStale: boolean;
  staleReason: string | null;
  lastAttemptUtc: string;
  publishedAtUtc: string;
  executionArn: string;
  s3RawKey: string;
  s3DiffKey: string;
}
export interface Execution {
  executionArn: string;
  status: string;
  steps: string[];
  failures?: string[];
  output: { status: string; errorCode?: string; attemptedRunTimeUtc?: string; currentRunTimeUtc?: string } | null;
}
export type Input = Pick<Trigger, "mode"> & Partial<Trigger>;
const base = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
export const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function call<T>(path: string, input?: Input): Promise<T> {
  const init: RequestInit = input ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input)
  } : {};
  const res = await fetch(base + "/v1/" + path, { ...init, signal: AbortSignal.timeout(12000) });
  if (res.status === 409) throw new Error("Forecast changed. Refresh to inspect the new run.");
  if (!res.ok) throw new Error(res.status === 429 ? "The demo is busy. Try again in a moment." :
    "Request failed (HTTP " + res.status + "). Try again.");
  return res.json();
}

export async function read(mode: Mode, replayId?: string) {
  const query = new URLSearchParams({ mode });
  if (replayId) query.set("replayId", replayId);
  const { latest } = await call<{latest: Head | null}>("corridor/latest?" + query);
  if (latest && latest.mode !== mode) throw new Error("Unexpected forecast mode");
  return latest;
}

export const status = (arn: string) => call<Execution>("ingest/status?executionArn=" + encodeURIComponent(arn));

export function artifact(key: string) {
  return call<unknown>("artifact?" + new URLSearchParams({key}));
}

export async function compareArchive(head:Head, window:string, replayId?:string) {
  const query = new URLSearchParams({mode:head.mode,runTimeUtc:head.runTimeUtc,window,kind:"diff"});
  if (replayId) query.set("replayId",replayId);
  const proof = await call<{key:string;slot:number;decisionDigest:string;verification:string}>("corridor/artifact?"+query);
  if (proof.key !== head.s3DiffKey || proof.slot !== head.slot || proof.decisionDigest !== head.decisionDigest)
    return "MISMATCH";
  return proof.verification;
}

export interface AudioResult {
  audioUrl: string;
  cacheHit: boolean;
  s3Key: string;
  scriptText: string;
}
export function audio(head: Head, window: string, lang: string, vehicle:VehicleProfile, replayId?: string) {
  const query = new URLSearchParams({ mode: head.mode, window, lang, vehicle, runTimeUtc: head.runTimeUtc });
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
