import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import {
  CopilotRequestSchema, HazardReportInput, KILL_SWITCH_KEYS, SCENARIO_IDS, activeHazardReports,
  buildDeterministicCopilotResponse, buildDriverBrief, computeSuite, copilotForecastFromHead,
  estimateIdleCost, getScenario, hazardReportFromInput, parseScenarioId, rawKey, replayTimes,
  type CopilotResponse, type HazardReport, type Mode, type SystemHealth
} from "../packages/shared/src";
import { replayRaw } from "../packages/shared/src/replay";
import { sealSuite } from "../backend/src/lib/evidence";

const modes = ["REPLAY", "WHIPSAW"] as const;
const watchMessage = "Pre-departure only. Check while parked with signal.";
const validWatchEmail = (value: string) => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const day = (offset: number) => new Date(Date.now() + 330 * 60_000 + offset * 86_400_000).toISOString().slice(0, 10);
const archive = new Map<string, unknown>();
const sessions = new Map<string, { mode: Mode; step: number; arn: string; stale?: boolean }>();
const executions = new Map<string, unknown>();
const hazards = new Map<string, HazardReport>();
const staticRoot = resolve(process.env.PASSHIFT_STATIC_ROOT ?? "frontend/dist");
const counters = { audioRequests: 0, audioCacheHits: 0, copilotRequests: 0, hazardSubmissions: 0, ingestTriggers: 0, cacheSamples: 0 };
let counter = 0;
const arn = () => "arn:aws:states:ap-south-1:000000000000:execution:LocalFixture:" + ++counter;

for (const mode of modes) {
  replayTimes(mode).forEach((time, i) => archive.set(rawKey(mode, time), replayRaw((i + 1) as 1 | 2 | 3, mode)));
  sessions.set(mode, { mode, step: 3, arn: arn() });
}

function suite(mode: Mode, step: number) {
  const frames = replayTimes(mode).slice(0, step).map(runTimeUtc => ({
    runTimeUtc, raw: archive.get(rawKey(mode, runTimeUtc))
  }));
  return sealSuite(computeSuite(mode, frames.at(-1)!, frames.slice(0, -1)));
}

function execution(executionArn: string, state: string, values: object = {}, failures: string[] = []) {
  const steps = ["FetchForecast", "ArchiveSnapshot", "ComputeAndPublish"];
  if (state === "STALE_LKG") steps.splice(1, 2, "MarkStaleLKG");
  const durations: Record<string, number> = state === "STALE_LKG"
    ? { FetchForecast: 2460, MarkStaleLKG: 420 }
    : { FetchForecast: 860, ArchiveSnapshot: 540, ComputeAndPublish: 1120 };
  return {
    executionArn, status: "SUCCEEDED", steps,
    stepTimings: steps.map(name => ({ name, durationMs: durations[name] ?? 500 })),
    failures, output: { status: state, ...values }
  };
}

function liveLatest(date5: string) {
  const sealed = suite("REPLAY", 3);
  const liveShift = Date.parse(date5 + "T00:00:00Z") - Date.parse(sealed.runTimeUtc);
  const shiftTime = (value: string | number) => new Date(Date.parse(String(value)) + liveShift).toISOString().replace(".000Z", "Z");
  const shiftRun = (run: Record<string, unknown> & { runTimeUtc: string }) => ({
    ...run, mode: "LIVE", windowDate: date5, runTimeUtc: shiftTime(run.runTimeUtc),
    ...(run.previousRunTimeUtc ? { previousRunTimeUtc: shiftTime(run.previousRunTimeUtc as string) } : {}),
    ...(Array.isArray(run.comparisonRuns) ? {
      comparisonRuns: (run.comparisonRuns as Record<string, unknown>[]).map(item => ({
        ...item, mode: "LIVE", windowDate: date5, runTimeUtc: shiftTime(item.runTimeUtc as string)
      }))
    } : {}),
    ...(Array.isArray(run.runEvaluations) ? {
      runEvaluations: (run.runEvaluations as Record<string, unknown>[]).map(item => ({
        ...item, runTimeUtc: shiftTime(item.runTimeUtc as string)
      }))
    } : {}),
    ...(Array.isArray(run.sources) ? {
      sources: (run.sources as Record<string, unknown>[]).map(source =>
        typeof source.runTimeUtc === "string" ? { ...source, runTimeUtc: shiftTime(source.runTimeUtc) } : source)
    } : {})
  });
  const baseRun = shiftRun(sealed as unknown as Record<string, unknown> & { runTimeUtc: string });
  const aligned = {
    ...baseRun,
    windows: sealed.windows.map(window => {
      const base = window as unknown as Record<string, unknown> & { runTimeUtc: string; comparisonRuns: Record<string, unknown>[] };
      return {
        ...shiftRun(base),
        comparisonRuns: base.comparisonRuns.map(item => ({
          ...item, mode: "LIVE", windowDate: date5, runTimeUtc: shiftTime(item.runTimeUtc as string)
        }))
      };
    })
  };
  return {
    ...aligned, mode: "LIVE", windowDate: date5, executionArn: "local-live-fixture",
    lastAttemptUtc: aligned.runTimeUtc, publishedAtUtc: new Date().toISOString(),
    isStale: false, staleReason: null, s3RawKey: "fixture-live-raw", s3DiffKey: "fixture-live-diff"
  };
}

async function readBody(req: IncomingMessage) {
  let body = "";
  for await (const chunk of req) body += chunk;
  return body;
}

function json(res: ServerResponse, code: number, value: unknown) {
  res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

const staticTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".woff": "font/woff", ".woff2": "font/woff2", ".png": "image/png", ".webmanifest": "application/manifest+json",
  ".json": "application/json", ".ico": "image/x-icon"
};

function lastIngest() {
  const last = sessions.get("LIVE") ?? sessions.get("REPLAY");
  if (!last) return null;
  const sealed = suite(last.mode === "LIVE" ? "REPLAY" : last.mode, last.step);
  return { executionArn: last.arn, status: last.stale ? "STALE_LKG" : "PUBLISHED", runTimeUtc: sealed.runTimeUtc, publishedAtUtc: sealed.runTimeUtc };
}

function systemHealth(): SystemHealth {
  const samples = counters.audioRequests;
  const cacheHitRatio = samples > 0 ? Number((counters.audioCacheHits / samples).toFixed(3)) : null;
  const killSwitches: Record<string, boolean> = {};
  for (const key of KILL_SWITCH_KEYS) killSwitches[key] = true;
  const requestsUsed = counters.copilotRequests + counters.hazardSubmissions;
  const requestsCap = 2000;
  return {
    source: "LOCAL_FIXTURE",
    degraded: false,
    degradedReasons: [],
    generatedAtUtc: new Date().toISOString(),
    killSwitches,
    cache: { audioRequests: samples, cacheHits: counters.audioCacheHits, cacheHitRatio },
    budget: {
      requestsUsed, requestsCap, tokensUsed: counters.copilotRequests * 140, tokensCap: 50000,
      remainingPct: Math.max(0, 100 - Math.round(requestsUsed / requestsCap * 100))
    },
    lastIngest: lastIngest(),
    idleCostEstimate: estimateIdleCost()
  };
}

const server = createServer(async (req, res) => {
  try {
    const { pathname, searchParams: q } = new URL(req.url ?? "/", "http://127.0.0.1");
    const mode = (q.get("mode") ?? "REPLAY") as Mode;
    const saved = sessions.get(q.get("replayId") ?? mode);

    if (pathname === "/v1/corridor" || pathname === "/v1/corridor/latest") {
      if (mode === "LIVE") {
        const date5 = q.get("date") ?? day(0);
        if (date5 === day(2)) return json(res, 200, { latest: null, runs: [] });
        return json(res, 200, { latest: liveLatest(date5), runs: [] });
      }
      if (!saved) return json(res, 200, { latest: null, runs: [] });
      const sealed = suite(saved.mode, saved.step);
      return json(res, 200, {
        latest: {
          ...sealed, executionArn: saved.arn, lastAttemptUtc: sealed.runTimeUtc, publishedAtUtc: sealed.runTimeUtc,
          isStale: !!saved.stale, staleReason: saved.stale ? "Fixture 429" : null,
          s3RawKey: rawKey(mode, sealed.runTimeUtc), s3DiffKey: "fixture-diff-" + saved.step
        }, runs: []
      });
    }
    if (pathname === "/v1/ingest/trigger") {
      const input = JSON.parse(await readBody(req));
      counters.ingestTriggers += 1;
      const id = input.replayId;
      const record = sessions.get(id);
      const nextArn = arn();
      if (input.race) {
        const loser = arn();
        const concurrentRun = replayTimes(input.mode)[Math.max(0, (input.runStep ?? 2) - 1)];
        sessions.set(id, { mode: input.mode, step: input.runStep, arn: nextArn });
        executions.set(nextArn, execution(nextArn, "PUBLISHED"));
        executions.set(loser, execution(loser, "REJECTED_CONCURRENT_HEAD", {
          errorCode: "ConditionalCheckFailedException", attemptedRunTimeUtc: concurrentRun, currentRunTimeUtc: concurrentRun
        }));
        return json(res, 200, { status: "RUNNING", executions: [nextArn, loser].map(executionArn => ({ executionArn, status: "RUNNING" })) });
      }
      if (input.injectFault === "429" && record) {
        record.stale = true;
        executions.set(nextArn, execution(nextArn, "STALE_LKG", {}, Array(3).fill("UpstreamRateLimitError")));
      } else if (input.simulateOutOfOrder && record) {
        executions.set(nextArn, execution(nextArn, "REJECTED_OUT_OF_ORDER", {
          errorCode: "ConditionalCheckFailedException",
          attemptedRunTimeUtc: replayTimes(input.mode)[record.step - 2],
          currentRunTimeUtc: replayTimes(input.mode)[record.step - 1]
        }));
      } else {
        const step = input.runStep ?? 3;
        if (id) sessions.set(id, { mode: input.mode, step, arn: nextArn });
        else if (input.mode === "LIVE") sessions.set("LIVE", { mode: "LIVE", step: 3, arn: nextArn });
        else sessions.set(input.mode, { mode: input.mode, step, arn: nextArn });
        executions.set(nextArn, execution(nextArn, "PUBLISHED"));
      }
      return json(res, 200, { status: "RUNNING", executionArn: nextArn });
    }
    if (pathname === "/v1/ingest/status") {
      const a = q.get("executionArn") ?? "";
      const b = q.get("peerExecutionArn");
      if (b) return json(res, 200, { status: "COMPLETE", executions: [executions.get(a), executions.get(b)] });
      return json(res, 200, executions.get(a) ?? execution(a, "PUBLISHED"));
    }
    if (pathname === "/v1/corridor/artifact" && saved) {
      const sealed = suite(saved.mode, saved.step);
      return json(res, 200, { key: "fixture-diff-" + saved.step, artifact: sealed });
    }
    if (pathname === "/v1/artifact") {
      return json(res, 200, archive.get(q.get("key") ?? "") ?? suite("REPLAY", 3));
    }
    if (pathname === "/v1/watches") {
      if (req.method !== "POST") return json(res, 405, { error: "Use POST" });
      let value: unknown;
      try { value = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: "Invalid JSON" }); }
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return json(res, 400, { error: "Select a valid pre-departure watch while parked with signal." });
      }
      const body = value as Record<string, unknown>;
      const { mode: watchMode, date, window, channel = "test", email, preDeparture } = body;
      const valid = typeof watchMode === "string" && ["LIVE", "REPLAY", "WHIPSAW"].includes(watchMode) &&
        typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        typeof window === "string" && window.trim().length > 0 &&
        (channel === "test" || channel === "email") &&
        (preDeparture === undefined || preDeparture === true) &&
        (channel !== "email" || (typeof email === "string" && validWatchEmail(email.trim())));
      if (!valid) {
        return json(res, 400, { error: "Select a valid pre-departure watch while parked with signal." });
      }
      const status = watchMode === "LIVE" && channel === "email" ? "CONFIRMATION_REQUIRED" : "TEST_SINK";
      return json(res, status === "CONFIRMATION_REQUIRED" ? 202 : 200, {
        status, mode: watchMode, date, window, channel, message: watchMessage,
        source: "LOCAL_FIXTURE", localFixture: true, emailSent: false
      });
    }
    if (pathname === "/v1/brief/audio" && (saved || mode === "LIVE")) {
      counters.audioRequests += 1;
      counters.audioCacheHits += 1;
      const slots = ["0530-0830", "0830-1130", "1130-1430", "1430-1730"];
      const slot = Math.max(0, slots.indexOf(q.get("window") ?? ""));
      const current = mode === "LIVE"
        ? { ...suite("REPLAY", 3).windows[slot]!, mode: "LIVE" as const, windowDate: q.get("date") ?? day(0) }
        : suite(saved!.mode, saved!.step).windows[slot]!;
      return json(res, 200, {
        audioUrl: "/clip.wav", cacheHit: true, s3Key: "fixture-clip",
        scriptText: buildDriverBrief(current, q.get("lang") === "hi" ? "hi" : "en", q.get("vehicle") === "2WD" ? "2WD" : "4X4")
      });
    }
    if (pathname === "/clip.wav") {
      const wav = Buffer.alloc(44 + 48_000);
      wav.write("RIFF", 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16);
      wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
      wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(wav.length - 44, 40);
      return res.writeHead(200, { "Content-Type": "audio/wav" }).end(wav);
    }
    if (pathname === "/api/hazards") {
      if (req.method === "POST") {
        let value: unknown;
        try { value = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: "Invalid JSON" }); }
        const parsed = HazardReportInput.safeParse(value);
        if (!parsed.success) return json(res, 400, { error: "Invalid hazard report" });
        const report = hazardReportFromInput(parsed.data, { id: randomUUID(), nowMs: Date.now(), source: "LOCAL_FIXTURE" });
        hazards.set(report.id, report);
        counters.hazardSubmissions += 1;
        return json(res, 200, { report, ttlSeconds: 6 * 60 * 60, source: "LOCAL_FIXTURE" });
      }
      return json(res, 200, { reports: activeHazardReports([...hazards.values()]), ttlSeconds: 6 * 60 * 60, source: "LOCAL_FIXTURE" });
    }
    if (pathname === "/api/copilot") {
      if (req.method !== "POST") return json(res, 405, { error: "Use POST" });
      let value: unknown;
      try { value = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: "Invalid JSON" }); }
      const parsed = CopilotRequestSchema.safeParse(value);
      if (!parsed.success) return json(res, 400, { error: "Invalid copilot request" });
      counters.copilotRequests += 1;
      const ctx = parsed.data.context;
      let forecast: ReturnType<typeof getScenario>;
      if (ctx) {
        type CopilotHead = Parameters<typeof copilotForecastFromHead>[0];
        let head: CopilotHead;
        if (ctx.mode === "LIVE") {
          if (ctx.date !== day(0) && ctx.date !== day(1)) {
            return json(res, 404, { error: "No verified forecast is available for this Copilot question." });
          }
          head = liveLatest(ctx.date) as unknown as CopilotHead;
        } else {
          const saved = sessions.get(("replayId" in ctx ? ctx.replayId : undefined) ?? ctx.mode);
          if (!saved) return json(res, 404, { error: "No verified forecast is available for this Copilot question." });
          const sealed = suite(saved.mode, saved.step);
          head = {
            mode: saved.mode, runTimeUtc: sealed.runTimeUtc,
            windowDate: (sealed as { windowDate?: string }).windowDate ?? ctx.date,
            isStale: !!saved.stale, windows: sealed.windows
          } as unknown as CopilotHead;
        }
        if (head.windowDate !== ctx.date || !Array.isArray(head.windows) || !head.windows[ctx.slot]) {
          return json(res, 404, { error: "No verified forecast is available for this Copilot question." });
        }
        if (ctx.runTimeUtc !== undefined && head.runTimeUtc !== ctx.runTimeUtc) {
          return json(res, 409, { error: "Forecast changed. Refresh before asking Copilot." });
        }
        forecast = copilotForecastFromHead(head);
      } else {
        const scenarioId = SCENARIO_IDS.includes(parsed.data.scenarioId as never) ? parseScenarioId(parsed.data.scenarioId) : "FORECAST_WHIPSAW";
        forecast = getScenario(scenarioId);
      }
      const base = buildDeterministicCopilotResponse(forecast, parsed.data, "DETERMINISTIC_FALLBACK");
      const response: CopilotResponse = {
        ...base,
        audioUrl: "/clip.wav", audioS3Key: `local-fixture-copilot-${base.language}`,
        audioCacheHit: true, audioVoice: "Local fixture silent clip (not Polly)"
      };
      return json(res, 200, response);
    }
    if (pathname === "/api/system-health") {
      return json(res, 200, systemHealth());
    }
    if (pathname === "/manifest.webmanifest") {
      res.setHeader("Content-Type", staticTypes[".webmanifest"]!);
      return res.end(await readFile(resolve(staticRoot, "manifest.webmanifest")));
    }
    const file = resolve(staticRoot, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(staticRoot + sep) && file !== staticRoot) return res.writeHead(404).end();
    try {
      res.setHeader("Content-Type", staticTypes[extname(file)] ?? "application/octet-stream");
      res.end(await readFile(file));
    } catch {
      // SPA fallback for client routes without an extension.
      if (!extname(pathname)) {
        try {
          res.setHeader("Content-Type", staticTypes[".html"]!);
          return res.end(await readFile(resolve(staticRoot, "index.html")));
        } catch { /* fall through */ }
      }
      res.writeHead(404).end();
    }
    return undefined;
  } catch (error) {
    return json(res, 500, { error: error instanceof Error ? error.message : "Local fixture error" });
  }
});

const portArgIndex = process.argv.indexOf("--port");
const port = Number(portArgIndex >= 0 ? process.argv[portArgIndex + 1] : process.env.PORT ?? 4317);
server.listen(port, "127.0.0.1", () => {
  const address = server.address();
  const value = typeof address === "object" && address ? address.port : port;
  console.log(`http://127.0.0.1:${value}/`);
});
