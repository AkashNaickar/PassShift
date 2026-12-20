import { DescribeExecutionCommand, GetExecutionHistoryCommand, SFNClient,
  StartExecutionCommand } from "@aws-sdk/client-sfn";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { Mode, ReplayId, TargetDate, Trigger, copilotForecastFromHead, replayTimes, windows, canPlan, withCheckpointFlags, type CorridorDiff } from "@passshift/shared";
import { audioBrief, KillSwitchError } from "../lib/audio";
import { history, latest, servingHead, type Published } from "../lib/dynamo";
import { verifyWindow } from "../lib/evidence";
import { emitMetric, env, log } from "../lib/logger";
import { readJson } from "../lib/s3";
import { CooldownError, enforceCooldown } from "../lib/cooldown";
import { createWatch, parseWatch } from "../lib/watches";
import { createHazardReport, listHazardReports } from "../lib/hazards";
import { processCopilotRequest, CopilotForecastConflictError } from "../lib/copilot";
import { getSystemHealth } from "../lib/systemHealth";
import { roadAdvisory } from "../lib/roadAdvisory";

export const sfn = new SFNClient({});
type Query = Record<string, string | undefined>;
const response = (code: number, value: unknown) => ({
  statusCode: code,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify(value)
});
const problem = (code: number, error: string) => response(code, { error });

type HistoryEventLike = {
  timestamp?: Date | string;
  stateEnteredEventDetails?: { name?: string } | null;
  stateExitedEventDetails?: { name?: string } | null;
  lambdaFunctionFailedEventDetails?: { error?: string } | null;
};
const eventTime = (value: Date | string | undefined) => value === undefined ? undefined : new Date(value).getTime();

// Derived directly from Step Functions history timestamps; never synthesized for live runs.
function stepTimingsFrom(events: HistoryEventLike[]) {
  const entered = new Map<string, number>();
  const timings: { name: string; durationMs: number }[] = [];
  for (const event of events) {
    const enteredName = event.stateEnteredEventDetails?.name;
    const started = eventTime(event.timestamp);
    if (enteredName && started !== undefined) entered.set(enteredName, started);
    const exitedName = event.stateExitedEventDetails?.name;
    const ended = eventTime(event.timestamp);
    if (exitedName && ended !== undefined) {
      const start = entered.get(exitedName);
      if (start !== undefined && ended >= start) {
        timings.push({ name: exitedName, durationMs: Math.round(ended - start) });
        entered.delete(exitedName);
      }
    }
  }
  return timings;
}

async function status(query: Query): Promise<ReturnType<typeof response>> {
  if (query.peerExecutionArn !== undefined) {
    const executions = [];
    const outcomes = await Promise.all([query.executionArn,query.peerExecutionArn].map(async executionArn => {
      try {
        return await status({executionArn});
      } catch (error) {
        if (!(error instanceof Error && error.name === "ExecutionDoesNotExist")) throw error;
        return response(200,{executionArn,status:"NOT_FOUND",output:null});
      }
    }));
    for (const outcome of outcomes) {
      if (outcome.statusCode !== 200) return outcome;
      executions.push(JSON.parse(outcome.body));
    }
    return response(200,{status:executions.some(e => e.status === "RUNNING") ? "RUNNING" : "COMPLETE",executions});
  }
  const arn = query.executionArn ?? "";
  const prefix = env("MACHINE_ARN").replace(":stateMachine:", ":execution:") + ":";
  if (!arn.startsWith(prefix) || !/^[a-zA-Z0-9_-]{1,80}$/.test(arn.slice(prefix.length))) {
    return problem(400, "Expected a PassShift execution ARN");
  }
  const [execution, historyPage] = await Promise.all([
    sfn.send(new DescribeExecutionCommand({ executionArn: arn })),
    sfn.send(new GetExecutionHistoryCommand({ executionArn: arn, includeExecutionData: false,
      reverseOrder: true, maxResults: 80 }))
  ]);
  const events = [...(historyPage.events ?? [])].reverse() as HistoryEventLike[];
  const steps = events.flatMap(e =>
    e.stateEnteredEventDetails?.name ? [e.stateEnteredEventDetails.name] : []);
  const failures = events.flatMap(e => e.lambdaFunctionFailedEventDetails?.error
    ? [e.lambdaFunctionFailedEventDetails.error] : []);
  return response(200, {
    executionArn: arn, status: execution.status, steps, stepTimings: stepTimingsFrom(events), failures,
    output: execution.output ? JSON.parse(execution.output) : null,
    error: execution.error ?? null
  });
}

// A historical artifact retains its as-published label even when the display rule changes.
function displayDiff<T extends CorridorDiff>(diff: T) {
  if (diff.evidence) return diff;
  return {
    ...diff,
    checkpoints: withCheckpointFlags(diff.checkpoints),
    comparisonRuns: diff.comparisonRuns.map(run => ({ ...run, checkpoints: withCheckpointFlags(run.checkpoints) }))
  };
}

function displayRun(run: Published) {
  return { ...displayDiff(run), windows: run.windows.map(displayDiff) };
}

export async function route(routeKey: string, query: Query, body: string, caller?:{sourceIp?:string}) {
  if (routeKey === "GET /api/system-health") {
    return response(200, await getSystemHealth());
  }
  if (routeKey === "POST /api/copilot") {
    if (Buffer.byteLength(body) > 8 * 1024) return problem(413, "Copilot request is too large");
    let value: unknown;
    try { value = JSON.parse(body); } catch { return problem(400, "Invalid JSON"); }
    const outcome = await processCopilotRequest(value, {
      ...(caller ? { caller } : {}),
      loadForecast: async context => {
        const head = context.mode === "LIVE"
          ? await latest("LIVE", undefined, context.date)
          : await latest(context.mode, context.replayId, undefined);
        if (!head || head.windowDate !== context.date || !head.windows?.[context.slot]) return null;
        if (context.runTimeUtc && head.runTimeUtc !== context.runTimeUtc) {
          throw new CopilotForecastConflictError();
        }
        const forecast = copilotForecastFromHead(head);
        return forecast.hours.length ? forecast : null;
      }
    });
    if (!outcome.ok) return problem(outcome.code, outcome.error);
    return response(200, outcome.response);
  }
  if (routeKey === "POST /api/hazards") {
    let value: unknown;
    try { value = JSON.parse(body); } catch { return problem(400, "Invalid JSON"); }
    const created = await createHazardReport(value, { ...(caller ? { caller } : {}) });
    if (!created.ok) return problem(created.code, created.error);
    return response(200, { report: created.report, ttlSeconds: created.ttlSeconds, source: "DYNAMODB" });
  }
  if (routeKey === "GET /api/hazards") {
    const reports = await listHazardReports();
    return response(200, { reports, ttlSeconds: 6 * 60 * 60, source: "DYNAMODB" });
  }
  if (routeKey === "GET /v1/artifact") {
    const key = query.key ?? "";
    const match = /^(?:(?:snapshots|diffs)\/(?:LIVE|REPLAY|WHIPSAW)\/suite|diffs\/LIVE\/date\/\d{4}-\d\d-\d\d)\/\d{4}-\d\d-\d\dT\d\d:00:00Z(?:-[a-f0-9]{64})?\.json$/.exec(key);
    const session = /^diffs\/replay-sessions\/([a-fA-F0-9-]+)\/(?:REPLAY|WHIPSAW)\/\d{4}-\d\d-\d\dT\d\d:00:00Z(?:-[a-f0-9]{64})?\.json$/.exec(key);
    if (match?.[0] !== key && (session?.[0] !== key || !ReplayId.safeParse(session[1]).success)) {
      return problem(400,"Invalid forecast key");
    }
    try {
      return response(200, await readJson(key));
    } catch (e) {
      if (e instanceof Error && ["NoSuchKey","AccessDenied"].includes(e.name)) return problem(404,"Artifact missing");
      throw e;
    }
  }
  if (routeKey === "GET /v1/ingest/status") return status(query);
  if (routeKey === "POST /v1/watches") {
    let value:unknown;
    try { value = JSON.parse(body); } catch { return problem(400,"Invalid JSON"); }
    const watch = parseWatch(value);
    if (!watch.success) return problem(400,"Select a valid pre-departure watch while parked with signal.");
    if (caller) await enforceCooldown("WATCH",caller.sourceIp);
    const result = await createWatch(watch.data,Date.now());
    return result ? response(202,result) : problem(409,"Select an upcoming crossing window.");
  }
  if (routeKey === "POST /v1/ingest/trigger") {
    let value: unknown;
    try { value = JSON.parse(body); } catch { return problem(400, "Invalid JSON"); }
    const request = Trigger.safeParse(value);
    if (!request.success) return problem(400, "Invalid trigger parameters");
    const isolatedReplay = request.data.mode === "REPLAY" && Boolean(request.data.replayId);
    if (request.data.injectFault !== "NONE" && !isolatedReplay) {
      return problem(400, "Inject faults in an isolated REPLAY session");
    }
    if (caller) await enforceCooldown(request.data.mode === "LIVE" ? "INGEST" : "REPLAY",caller.sourceIp);
    if (request.data.race) {
      const runStep = request.data.runStep ?? 1;
      const replayHead = await latest("REPLAY",request.data.replayId);
      if (replayHead?.runTimeUtc !== replayTimes("REPLAY")[runStep - 2])
        return problem(409,"Race requires an unpublished replay step after its predecessor.");
      const stateMachineArn = env("MACHINE_ARN");
      const input = JSON.stringify({...request.data,runStep});
      const raceId = request.data.replayId + "-" + runStep;
      const prefix = stateMachineArn.replace(":stateMachine:", ":execution:") + ":";
      const executions = await Promise.all(["a","b"].map(async leg => {
        const name = "race-" + raceId + "-" + leg;
        try {
          const started = await sfn.send(new StartExecutionCommand({stateMachineArn,input,name}));
          return {executionArn:started.executionArn,status:"RUNNING"};
        } catch (error) {
          const code = error instanceof Error ? error.name : "Error";
          if (code === "ExecutionAlreadyExists") return {executionArn:prefix + name,status:"EXISTS"};
          return {executionArn:prefix + name,status:"START_UNCONFIRMED",error:code};
        }
      }));
      const started = executions.filter(e => e.status !== "START_UNCONFIRMED").length;
      return response(started ? 202 : 502,{status:started === 2 ? "RUNNING" : "START_UNCONFIRMED",raceId,executions});
    }
    const started = await sfn.send(new StartExecutionCommand({
      stateMachineArn: env("MACHINE_ARN"), input: JSON.stringify(request.data)
    }));
    return response(202, { status: "RUNNING", executionArn: started.executionArn });
  }

  const parsed = Mode.safeParse(query.mode);
  if (!parsed.success) return problem(400, "Expected mode LIVE, REPLAY, or WHIPSAW");
  const mode = parsed.data;
  const replayId = query.replayId;
  const date = query.date;
  if (date !== undefined && (mode !== "LIVE" || !TargetDate.safeParse(date).success))
    return problem(400,"Expected a LIVE target date in YYYY-MM-DD format");
  const selectHead = async () => date ? {head:await latest(mode,undefined,date),legacy:false} : servingHead(mode,replayId);
  if (replayId !== undefined && (mode === "LIVE" || !ReplayId.safeParse(replayId).success)) {
    return problem(400, "Invalid replay session");
  }
  if (routeKey === "GET /v1/corridor" && query.advisory === "1") {
    if (mode !== "LIVE" && mode !== "REPLAY") return problem(400, "Advisory is available for LIVE or REPLAY mode");
    return response(200, await roadAdvisory(mode));
  }
  if (routeKey === "GET /v1/brief/audio") {
    const index = windows.findIndex(w => w.id === (query.window ?? windows[0].id));
    const lang = query.lang;
    const vehicle = query.vehicle;
    if (vehicle !== undefined && vehicle !== "2WD" && vehicle !== "4X4") return problem(400,"Invalid vehicle");
    if (index < 0 || (lang !== "hi" && lang !== "en")) return problem(400,"Invalid language or window");
    const {head} = await selectHead();
    if (!head) return problem(404,"No published forecast");
    if (head.isStale || (query.runTimeUtc && head.runTimeUtc !== query.runTimeUtc)) {
      return problem(409,"Check the latest verified forecast before playing audio");
    }
    const selected = head.windows[index]!;
    if (!canPlan(selected,Date.now())) return problem(409,"Select an upcoming crossing window");
    if (query.decisionDigest && query.decisionDigest !== selected.decisionDigest)
      return problem(409,"Decision changed. Refresh before playback.");
    return response(200,await audioBrief(selected,lang,vehicle,caller));
  }
  if (routeKey === "GET /v1/corridor/artifact") {
    const { kind, runTimeUtc } = query;
    if ((kind !== "snapshot" && kind !== "diff") || !runTimeUtc) return problem(400, "Select a published artifact");
    const {head} = await selectHead();
    if (!head) return problem(404, "No published run");
    if (head.runTimeUtc !== runTimeUtc) return problem(409, "Forecast changed. Refresh to inspect the new run.");
    // Only follow committed pointers from DynamoDB. Never use a caller-supplied S3 key.
    const key = kind === "snapshot" ? head.s3RawKey : head.s3DiffKey;
    const artifact = await readJson(key);
    if (kind === "diff" && query.window !== undefined) {
      const slot = windows.findIndex(w=>w.id === query.window);
      if (slot < 0) return problem(400,"Invalid window");
      const published = head.windows[slot]!;
      const stored = (artifact as {windows?:Published["windows"]}).windows?.[slot];
      const verification = stored ? verifyWindow(stored,published) : "MISMATCH";
      return response(200,{mode,key,runTimeUtc,slot,verification,decisionDigest:published.decisionDigest});
    }
    return response(200, { mode, key, runTimeUtc, artifact });
  }
  if (routeKey === "GET /v1/corridor/history") {
    const limit = Number(query.limit ?? "10");
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) return problem(400, "Expected limit 1 to 50");
    const {legacy} = await selectHead();
    return response(200, { mode, runs: (await history(mode, limit, undefined, replayId,legacy,date)).map(displayRun) });
  }
  if (routeKey === "GET /v1/corridor/latest" || routeKey === "GET /v1/corridor") {
    const {head,legacy} = await selectHead();
    if (!head) return response(200, { mode, status: "UNAVAILABLE", latest: null, runs: [] });
    return response(200, {
      mode, status: head.isStale ? "STALE_LKG" : head.signal,
      latest: displayRun(head),
      runs: (await history(mode, 3, head.runTimeUtc, replayId,legacy,date)).map(displayRun)
    });
  }
  return problem(404, "Unknown route");
}

export async function handler(event: APIGatewayProxyEventV2) {
  const start = Date.now();
  const query = event.queryStringParameters ?? {};
  const body = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString() : event.body ?? "";
  let result;
  try {
    result = await route(event.routeKey, query, body, {sourceIp:event.requestContext.http?.sourceIp});
  } catch (e) {
    result = e instanceof CooldownError ? problem(429,"Wait briefly before trying again.") :
      e instanceof KillSwitchError ? problem(503, "Polly speech is temporarily disabled.") :
      e instanceof CopilotForecastConflictError ? problem(409, e.message) :
      e instanceof Error && e.name === "ExecutionDoesNotExist" ?
      problem(404, "Execution not found") : problem(502, "AWS operation failed");
  }
  const data = JSON.parse(result.body);
  let mode = data.mode ?? query.mode ?? data.output?.mode;
  if (!mode && event.routeKey === "POST /v1/ingest/trigger" && result.statusCode === 202) {
    mode = JSON.parse(body).mode;
  }
  log("API_REQUEST", {
    correlationId: data.executionArn ?? event.requestContext.requestId,
    mode: Mode.safeParse(mode).data ?? null,
    runTimeUtc: data.latest?.runTimeUtc ?? data.output?.runTimeUtc ?? data.runTimeUtc ?? null,
    invariantResult: data.output?.status ?? data.status ?? String(result.statusCode),
    durationMs: Date.now() - start
  }, { routeKey: event.routeKey, statusCode: result.statusCode });
  emitMetric("LambdaDuration", Date.now() - start, "Milliseconds", {function:"api"});
  return result;
}
