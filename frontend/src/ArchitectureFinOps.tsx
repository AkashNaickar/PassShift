import { Fragment, useEffect, useState } from "react";
import { Activity, ChevronLeft, ChevronRight, Cloud, Database, Pause, Play, Server, ShieldCheck, TriangleAlert, Zap } from "lucide-react";
import {
  KILL_SWITCH_KEYS, KILL_SWITCH_LABELS, buildDegradedSystemHealth, estimateIdleCost, remainingBudgetPct,
  type SystemHealth
} from "@passshift/shared";
import "./pipeline.css";
import "./arch-live.css";

interface CloudWatchAlarmSummary {
  name: string;
  state: string;
  metric: string | null;
}

interface CloudWatchAlarmsHealth {
  available: boolean;
  okCount: number;
  alarmCount: number;
  totalCount: number;
  list: CloudWatchAlarmSummary[];
}

type LiveSystemHealth = SystemHealth & {
  cloudwatchAlarms?: CloudWatchAlarmsHealth;
  xrayTraceId?: string | null;
};

interface ArchNode {
  id: string; label: string; sub: string; layer: string;
}

interface ArchStage {
  id: string; label: string; handoff: string; nodes: ArchNode[];
}

interface ArchStep {
  id: string; kicker: string; title: string; summary: string; bullets: string[]; nodes: string[]; icon: typeof Cloud;
}

const STAGES: ArchStage[] = [
  {
    id: "edge", label: "Edge & API entry", handoff: "routes",
    nodes: [
      { id: "edge", label: "Custom domain + ACM", sub: "Regional HTTPS · Mumbai", layer: "edge" },
      { id: "browser", label: "HTTP API Gateway · 17 routes", sub: "Throttling · SiteFunction → private S3", layer: "edge" }
    ]
  },
  {
    id: "schedule", label: "Scheduled ingest", handoff: "publish",
    nodes: [
      { id: "schedule", label: "EventBridge Rule · 6h", sub: "{\"mode\":\"LIVE\"} · retries ×3", layer: "schedule" },
      { id: "sfn", label: "Step Functions Standard + LKG", sub: "Retry · fence · SQS DLQ", layer: "schedule" }
    ]
  },
  {
    id: "api", label: "Read & data path", handoff: "evidence",
    nodes: [
      { id: "api", label: "7 Node 24 ARM64 Lambdas", sub: "Graviton · 256 MB · API + ingest", layer: "api" },
      { id: "db", label: "DDB Streams + SNS", sub: "LATEST alerts · versioned S3", layer: "api" }
    ]
  },
  {
    id: "ai", label: "Guarded AI", handoff: "controls",
    nodes: [
      { id: "rules", label: "Rules engine", sub: "Deterministic ground truth", layer: "ai" },
      { id: "bedrock", label: "Bedrock Nova 2 Lite", sub: "Guardrails · phrasing only", layer: "ai" },
      { id: "verifier", label: "Numeric verifier", sub: "Checks numbers + verdicts", layer: "ai" },
      { id: "polly", label: "Polly speech + cache", sub: "Kajal / Aditi · S3 audio cache", layer: "ai" }
    ]
  },
  {
    id: "finops", label: "Cost & safety", handoff: "",
    nodes: [
      { id: "finops", label: "3 SSM kill-switches", sub: "Bedrock · Polly · hazard writes", layer: "finops" },
      { id: "alarms", label: "8 alarms + X-Ray + idle", sub: "Live alarms · trace Root · $0.34/mo", layer: "finops" }
    ]
  }
];

const STEPS: ArchStep[] = [
  {
    id: "edge", kicker: "Stage 1 · Edge & delivery", title: "Custom domain + ACM → HTTP API Gateway → SiteFunction",
    summary: "One HTTPS origin serves the app and its API. API Gateway routes requests to the site or forecast Lambda in Mumbai.",
    bullets: [
      "ACM secures the regional custom domain. SiteFunction reads the private site prefix in S3 and sets the content security policy.",
      "Of the 17 routes, 13 serve API requests and four serve the site, logo and assets.",
      "Route throttles protect ingest, audio, hazards, copilot and system-health reads; CORS is pinned to AllowedOrigin and all public S3 access is blocked."
    ],
    nodes: ["edge", "browser"], icon: Cloud
  },
  {
    id: "schedule", kicker: "Stage 2 · Scheduled ingest", title: "EventBridge Rule (6h) → Step Functions Standard → LKG + SQS DLQ",
    summary: "Visitors never hit upstream weather providers. An EventBridge Rule starts a Standard Step Functions workflow every 6 hours with retries and a dead-letter queue; the workflow publishes atomically or preserves the last known good forecast.",
    bullets: [
      "EventBridge Rule rate(6 hours) sends {\"mode\":\"LIVE\"} with up to 3 retries (1-hour max age) and sends undelivered events to the SSE-enabled SQS DLQ with 4-day retention.",
      "Step Functions Standard (X-Ray enabled) runs FetchForecast → ArchiveSnapshot → ComputeAndPublish → MarkStaleLkg; 429/timeout retries back off, and failures fall back to the LKG head.",
      "ComputeAndPublish writes one DynamoDB transaction with conditional head fencing and immutable S3 evidence keys; IngestFailuresAlarm fires when an ingest execution fails."
    ],
    nodes: ["schedule", "sfn"], icon: Zap
  },
  {
    id: "api", kicker: "Stage 3 · Read & data path", title: "7 Node.js 24 ARM64 Lambdas + DynamoDB Streams + SNS + versioned S3",
    summary: "Seven core Lambda functions run on nodejs24.x arm64 (256 MB, 30 s, Active X-Ray): SiteFunction, FetchForecast, ArchiveSnapshot, ComputeAndPublish, MarkStaleLkg, AlertEvaluator and ApiFunction. ApiFunction serves the latest verified decision, evidence and audio; Streams and SNS fan out alerts.",
    bullets: [
      "ApiFunction reads LATEST, run history and replay partitions from single-table DynamoDB plus immutable S3 evidence; route throttles, cooldowns and no client-supplied keys protect paid paths.",
      "DynamoDB Streams (NEW_AND_OLD_IMAGES) filter on SK=LATEST and invoke AlertEvaluatorFunction with ReportBatchItemFailures; it queries WATCH#* rows and publishes to SNS WatchTopic for email subscribers.",
      "ForecastBucket is versioned with SSE AES256, a full public-access block and lifecycle expiry for replay, quarantine and audio prefixes. An optional AccountProfileFunction deploys only when EnableAccounts=true."
    ],
    nodes: ["api", "db"], icon: Server
  },
  {
    id: "ai", kicker: "Stage 4 · Guarded AI", title: "Deterministic rules → Bedrock Nova 2 Lite + Guardrails → Verifier → Polly cache",
    summary: "PassShift calculates the forecast and verdict first. Dispatch checks the wording against those facts and shows which provider answered.",
    bullets: [
      "Stage 1 parses English, Hindi and Hinglish intents locally; LOG_HAZARD_REPORT produces a real client mutation action.",
      "Nova 2 Lite is configured with a versioned Guardrail. When AWS throttles a request, Groq can phrase the same facts. A Guardrail block goes straight to a rule-based answer.",
      "Stage 3 verifies every numeric token against ground truth and rejects flipped verdict polarity; Stage 4 synthesizes Kajal/Aditi speech through Polly into a hash-addressed S3 audio cache, gated by EnableCopilotAudio and ENABLE_POLLY."
    ],
    nodes: ["rules", "bedrock", "verifier", "polly"], icon: ShieldCheck
  },
  {
    id: "finops", kicker: "Stage 5 · Cost & safety controls", title: "3 SSM switches · 8 CloudWatch alarms · X-Ray · idle estimate",
    summary: "Three SSM kill-switches, DynamoDB-enforced daily caps and eight CloudWatch alarms keep the stack inside Free Tier guardrails. Live DescribeAlarms counts and the invocation's X-Ray Root are surfaced honestly; the idle monthly cost is a planning estimate, not an AWS bill.",
    bullets: [
      "SSM parameters toggle ENABLE_BEDROCK, ENABLE_POLLY and ENABLE_HAZARD_WRITES without a deploy; ENABLE_POLLY gates Polly speech for both brief audio and Copilot.",
      "Daily request/token caps are counted and enforced in DynamoDB (BUDGET#DAILY#<IST date> / COUNTERS) before paid Bedrock phrasing or Polly speech calls run; hazard reports expire via a 6-hour TTL.",
      "Eight alarms cover IngestFailures, LambdaErrors, IngestDeliveryAlarm (SQS DLQ), Api5xx, Api4xx, LambdaDuration p95, DynamoDbThrottle and DailyBudgetCap; there is no monthly billing alarm. X-Ray traces Lambdas and the Standard workflow, and the $0.34/mo idle table is a planning estimate."
    ],
    nodes: ["finops", "alarms"], icon: Activity
  }
];

function stepIndexForNode(layer: string) {
  const index = STEPS.findIndex(step => step.id === layer);
  return index < 0 ? 0 : index;
}

export function ArchitectureFinOps() {
  const [step, setStep] = useState(0);
  const [auto, setAuto] = useState(false);
  const [health, setHealth] = useState<LiveSystemHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const activeStep = STEPS[step]!;
  const activeNodes = new Set(activeStep.nodes);

  useEffect(() => {
    if (!auto) return;
    const timer = setInterval(() => setStep(current => (current + 1) % STEPS.length), 3600);
    return () => clearInterval(timer);
  }, [auto]);

  useEffect(() => {
    let alive = true;
    const base = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
    void fetch(base + "/api/system-health", { headers: { accept: "application/json" }, signal: AbortSignal.timeout(6000) })
      .then(async response => {
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data = await response.json() as LiveSystemHealth;
        if (!data || typeof data !== "object" || !data.killSwitches || !data.idleCostEstimate) throw new Error("Invalid health response");
        if (alive) { setHealth(data); setLoading(false); }
      })
      .catch(() => {
        if (alive) { setHealth(buildDegradedSystemHealth(Date.now(), "backend_unavailable")); setLoading(false); }
      });
    return () => { alive = false; };
  }, []);

  function pickStep(next: number) {
    setAuto(false);
    setStep((next + STEPS.length) % STEPS.length);
  }

  const offline = !!health && health.degradedReasons.includes("backend_unavailable");
  const localFixture = health?.source === "LOCAL_FIXTURE";
  const cost = health?.idleCostEstimate ?? estimateIdleCost();
  const budget = health && !offline && !health.degradedReasons.includes("dynamodb_counters_unavailable") ? health.budget : null;
  const remaining = budget && remainingBudgetPct(budget);
  const enabledSwitches = health ? KILL_SWITCH_KEYS.filter(key => health.killSwitches[key]).length : 0;
  const candidateAlarms = health?.cloudwatchAlarms;
  const alarms = candidateAlarms && candidateAlarms.available === true && Array.isArray(candidateAlarms.list) ? candidateAlarms : null;
  const xrayTraceId = health?.xrayTraceId ?? null;
  const ActiveIcon = activeStep.icon;

  return <section className="panel archFinOps" aria-label="AWS architecture and FinOps walkthrough" data-active-layer={activeStep.id} data-step-index={step}>
    <div className="archHead">
      <div>
        <h2>AWS architecture</h2>
        <p>Edge, ingest, read path, guarded AI and cost controls across five stages.</p>
      </div>
    </div>

    <div className="archDiagramWrap">
      <div className="archPipeline" role="group" aria-label="AWS architecture pipeline">
        {STAGES.map((stage, stageIndex) => {
          const stageActive = activeStep.id === stage.id;
          return <Fragment key={stage.id}>
            <section className="archStage" data-stage={stage.id} data-active={stageActive} aria-label={`Stage ${stageIndex + 1}: ${stage.label}`}>
              <header className="archStageHead">
                <span className="archStageNum" aria-hidden="true">{stageIndex + 1}</span>
                <span className="archStageLabel">{stage.label}</span>
              </header>
              <div className="archStageNodes">
                {stage.nodes.map(node => {
                  const active = activeNodes.has(node.id);
                  return <button key={node.id} type="button" className="archNode" data-node={node.id} data-layer={node.layer}
                    data-active={active} aria-label={`${node.label}: ${node.sub}`} aria-pressed={active}
                    onClick={() => pickStep(stepIndexForNode(node.layer))}
                    onKeyDown={event => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        pickStep(stepIndexForNode(node.layer));
                      }
                    }}>
                    <span className="archNodeLabel">{node.label}</span>
                    <span className="archNodeSub">{node.sub}</span>
                  </button>;
                })}
              </div>
            </section>
            {stage.handoff && <div className="archFlowLink" data-active={stageActive} aria-hidden="true">
              <span>{stage.handoff}</span>
            </div>}
          </Fragment>;
        })}
      </div>
    </div>

    <div className="archWalkthrough">
      <div className="archControls">
        <button type="button" aria-label="Previous architecture step" disabled={step === 0} onClick={() => pickStep(step - 1)}><ChevronLeft size={17} aria-hidden="true"/></button>
        <span className="archStepCount" data-step-count={STEPS.length}>Step {step + 1} / {STEPS.length}</span>
        <button type="button" aria-label="Next architecture step" disabled={step === STEPS.length - 1} onClick={() => pickStep(step + 1)}><ChevronRight size={17} aria-hidden="true"/></button>
        <button type="button" className="archAuto" aria-pressed={auto} onClick={() => setAuto(!auto)}>
          {auto ? <Pause size={14} aria-hidden="true"/> : <Play size={14} aria-hidden="true"/>}{auto ? "Pause tour" : "Auto-play tour"}
        </button>
      </div>
      <div className="archStepDots" role="group" aria-label="Architecture steps">
        {STEPS.map((item, index) => <button key={item.id} type="button" aria-label={`Show step ${index + 1}: ${item.title}`}
          aria-current={index === step ? "step" : undefined} aria-pressed={index === step}
          data-step={item.id} onClick={() => pickStep(index)}>{index + 1}</button>)}
      </div>
      <div className="archDetail" data-active-detail={activeStep.id}>
        <span className="archKicker"><ActiveIcon size={13} aria-hidden="true"/>{activeStep.kicker}</span>
        <h3>{activeStep.title}</h3>
        <p>{activeStep.summary}</p>
        <ul>{activeStep.bullets.map(bullet => <li key={bullet}>{bullet}</li>)}</ul>
      </div>
    </div>

    <section className="healthStrip" aria-label="Live system health and FinOps status" data-health-source={health?.source ?? "LOADING"} data-degraded={health?.degraded ?? false}>
      <div className="healthStripHead">
        <div>
          <h3>System health &amp; FinOps</h3>
          <p>{loading ? "Reading system health…" : localFixture
            ? "Local fixture telemetry · /api/system-health"
            : offline ? "Backend unavailable · planning view"
            : health?.degraded ? `Partially degraded: ${health.degradedReasons.join(", ")}`
            : "Live AWS health · /api/system-health"}</p>
        </div>
      </div>
      {loading ? <p className="healthLoading" role="status">Loading system health…</p> : health && <>
        <div className="healthGrid">
          <div className="healthCell" data-metric="cache-ratio" data-cache-ratio={health.cache.cacheHitRatio ?? ""}>
            <small>Cache hit ratio</small>
            <b>{health.cache.cacheHitRatio === null ? "No samples" : `${Math.round(health.cache.cacheHitRatio * 100)}%`}</b>
            <span>{health.cache.audioRequests > 0 ? `${health.cache.cacheHits} / ${health.cache.audioRequests} requests cached` : "No audio samples yet"}</span>
          </div>
          <div className="healthCell" data-metric="kill-switches" data-enabled-count={enabledSwitches}>
            <small>Active kill-switches</small>
            <b>{enabledSwitches} / {KILL_SWITCH_KEYS.length} enabled</b>
            <div className="switchChips">
              {KILL_SWITCH_KEYS.map(key => <span key={key} data-switch={key} data-enabled={health.killSwitches[key] ? "true" : "false"}
                className={health.killSwitches[key] ? "on" : "off"}>{KILL_SWITCH_LABELS[key]} · {health.killSwitches[key] ? "ON" : "OFF"}</span>)}
            </div>
          </div>
          <div className="healthCell" data-metric="budget" data-remaining-pct={remaining ?? undefined}>
            <small>Daily budget remaining</small>
            <b>{remaining === null ? "Unavailable" : remaining+"%"}</b>
            {budget && <span>{budget.requestsUsed.toLocaleString("en-US")} / {budget.requestsCap.toLocaleString("en-US")} requests · {budget.tokensUsed.toLocaleString("en-US")} / {budget.tokensCap.toLocaleString("en-US")} tokens</span>}
          </div>
          <div className="healthCell" data-metric="last-ingest">
            <small>Last Step Functions run</small>
            <b>{health.lastIngest ? health.lastIngest.status : "No LIVE run yet"}</b>
            <span>{health.lastIngest ? `${health.lastIngest.runTimeUtc} · ${health.lastIngest.executionArn.slice(-28)}` : "No LIVE run in this view"}</span>
          </div>
          <div className="healthCell highlight" data-metric="idle-cost" data-monthly-cost={cost.monthlyTotal}>
            <small>Idle monthly cost</small>
            <b>${cost.monthlyTotal.toFixed(2)}<span>/mo</span></b>
            <span>{cost.note}</span>
          </div>
        </div>
        <div className="liveTelemetryGrid">
          <div className="healthCell liveCell" data-metric="cloudwatch-alarms"
            data-alarms-available={alarms ? "true" : "false"}
            data-ok-count={alarms ? alarms.okCount : undefined}
            data-alarm-count={alarms ? alarms.alarmCount : undefined}
            data-total-count={alarms ? alarms.totalCount : undefined}>
            <small>CloudWatch Alarms</small>
            <b>{alarms?.totalCount ? `${alarms.okCount}/${alarms.totalCount} OK` : "Unavailable"}</b>
            <span>{alarms
              ? `${alarms.alarmCount} in alarm · ${alarms.totalCount - alarms.okCount - alarms.alarmCount} awaiting data`
              : health.degradedReasons.includes("cloudwatch_unavailable")
                ? "DescribeAlarms unavailable · cloudwatch_unavailable"
                : offline ? "Backend unavailable · alarm state unknown" : "Alarm telemetry unavailable for this source"}</span>
            {alarms && alarms.list.length > 0 && <ul className="alarmChips" aria-label="Live CloudWatch alarms under passshift prefix">
              {alarms.list.map(alarm => <li key={alarm.name} data-alarm-name={alarm.name} data-alarm-state={alarm.state}>
                <span className={`alarmState state-${alarm.state.toLowerCase()}`}>{alarm.state}</span>
                <span className="alarmName" title={alarm.metric ? `${alarm.name} · ${alarm.metric}` : alarm.name}>{alarm.name}</span>
              </li>)}
            </ul>}
            {alarms && alarms.list.length === 0 && <span>DescribeAlarms returned no alarms matching prefix "passshift".</span>}
          </div>
          <div className="healthCell liveCell" data-metric="xray-trace" data-xray-trace-id={xrayTraceId ?? ""}>
            <small>X-Ray Trace ID</small>
            <b>{xrayTraceId ? <code className="xrayTraceId">{xrayTraceId}</code> : "Unavailable"}</b>
            <span>{xrayTraceId
              ? "Live health request · Lambda"
              : "No trace returned for this request"}</span>
          </div>
        </div>
        {health.degraded && health.degradedReasons.length > 0 && <p className="healthDegraded" role="status"><TriangleAlert size={14} aria-hidden="true"/>Degraded: {health.degradedReasons.join(", ")}. Deterministic fallbacks remain active.</p>}
        <div className="costTable" role="table" aria-label="Estimated idle monthly cost breakdown">
          <div className="costRow head" role="row">
            <span role="columnheader">Service</span><span role="columnheader">Low-traffic assumption</span><span role="columnheader">Monthly</span>
          </div>
          {cost.items.map(item => <div className="costRow" role="row" key={item.service} data-cost-service={item.service}>
            <span role="cell" className="costService">{item.service}</span>
            <span role="cell" className="costAssumption">{item.assumption}</span>
            <span role="cell" className="costAmount">${item.monthlyUsd.toFixed(2)}</span>
          </div>)}
          <div className="costRow total" role="row">
            <span role="cell"><b>Total planning estimate</b></span><span role="cell">Cached audio · Free Tier awareness · TTL cleanup</span><span role="cell" className="costAmount">${cost.monthlyTotal.toFixed(2)}</span>
          </div>
        </div>
      </>}
    </section>

    <p className="sectionCaption">Infrastructure lives in <code>template.yaml</code> · costs are low-traffic planning estimates, not an AWS bill.</p>
  </section>;
}

// Keep reserved icons referenced for tree-shaken architecture cards.
export const architectureIcons = { Database, ShieldCheck };
