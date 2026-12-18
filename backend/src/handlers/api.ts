import { DescribeExecutionCommand, GetExecutionHistoryCommand, SFNClient,
  StartExecutionCommand } from "@aws-sdk/client-sfn";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { Mode, ReplayId, Trigger, windows, canPlan, withCheckpointFlags, type CorridorDiff } from "@passshift/shared";
import { audioBrief } from "../lib/audio";
import { history, servingHead, type Published } from "../lib/dynamo";
import { verifyWindow } from "../lib/evidence";
import { env, log } from "../lib/logger";
import { readJson } from "../lib/s3";

export const sfn = new SFNClient({});
type Query = Record<string, string | undefined>;
const response = (code: number, value: unknown) => ({
  statusCode: code,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify(value)
});
const problem = (code: number, error: string) => response(code, { error });

async function status(query: Query) {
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
  const events = historyPage.events ?? [];
  const steps = events.flatMap(e =>
    e.stateEnteredEventDetails?.name ? [e.stateEnteredEventDetails.name] : []).reverse();
  const failures = events.flatMap(e => e.lambdaFunctionFailedEventDetails?.error
    ? [e.lambdaFunctionFailedEventDetails.error] : []).reverse();
  return response(200, {
    executionArn: arn, status: execution.status, steps, failures,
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

export async function route(routeKey: string, query: Query, body: string) {
  if (routeKey === "GET /v1/artifact") {
    const key = query.key ?? "";
    const match = /^(snapshots|diffs)\/(LIVE|REPLAY|WHIPSAW)\/suite\/\d{4}-\d\d-\d\dT\d\d:00:00Z(?:-[a-f0-9]{64})?\.json$/.exec(key);
    if (!match || match[0] !== key) return problem(400,"Invalid forecast key");
    try {
      return response(200, await readJson(key));
    } catch (e) {
      if (e instanceof Error && ["NoSuchKey","AccessDenied"].includes(e.name)) return problem(404,"Artifact missing");
      throw e;
    }
  }
  if (routeKey === "GET /v1/ingest/status") return status(query);
  if (routeKey === "POST /v1/ingest/trigger") {
    let value: unknown;
    try { value = JSON.parse(body); } catch { return problem(400, "Invalid JSON"); }
    const request = Trigger.safeParse(value);
    if (!request.success) return problem(400, "Invalid trigger parameters");
    const isolatedReplay = request.data.mode === "REPLAY" && Boolean(request.data.replayId);
    if (request.data.injectFault !== "NONE" && !isolatedReplay) {
      return problem(400, "Inject faults in an isolated REPLAY session");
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
  if (replayId !== undefined && (mode === "LIVE" || !ReplayId.safeParse(replayId).success)) {
    return problem(400, "Invalid replay session");
  }
  if (routeKey === "GET /v1/brief/audio") {
    const index = windows.findIndex(w => w.id === (query.window ?? windows[0].id));
    const lang = query.lang;
    const vehicle = query.vehicle;
    if (vehicle !== undefined && vehicle !== "2WD" && vehicle !== "4X4") return problem(400,"Invalid vehicle");
    if (index < 0 || (lang !== "hi" && lang !== "en")) return problem(400,"Invalid language or window");
    const {head} = await servingHead(mode,replayId);
    if (!head) return problem(404,"No published forecast");
    if (head.isStale || (query.runTimeUtc && head.runTimeUtc !== query.runTimeUtc)) {
      return problem(409,"Check the latest verified forecast before playing audio");
    }
    const selected = head.windows[index]!;
    if (!canPlan(selected,Date.now())) return problem(409,"Select an upcoming crossing window");
    if (query.decisionDigest && query.decisionDigest !== selected.decisionDigest)
      return problem(409,"Decision changed. Refresh before playback.");
    return response(200,await audioBrief(selected,lang,vehicle));
  }
  if (routeKey === "GET /v1/corridor/artifact") {
    const { kind, runTimeUtc } = query;
    if ((kind !== "snapshot" && kind !== "diff") || !runTimeUtc) return problem(400, "Select a published artifact");
    const {head} = await servingHead(mode, replayId);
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
    const {legacy} = await servingHead(mode,replayId);
    return response(200, { mode, runs: (await history(mode, limit, undefined, replayId,legacy)).map(displayRun) });
  }
  if (routeKey === "GET /v1/corridor/latest") {
    const {head,legacy} = await servingHead(mode, replayId);
    if (!head) return response(200, { mode, status: "UNAVAILABLE", latest: null, runs: [] });
    return response(200, {
      mode, status: head.isStale ? "STALE_LKG" : head.signal,
      latest: displayRun(head),
      runs: (await history(mode, 3, head.runTimeUtc, replayId,legacy)).map(displayRun)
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
    result = await route(event.routeKey, query, body);
  } catch (e) {
    result = e instanceof Error && e.name === "ExecutionDoesNotExist" ?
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
  return result;
}
