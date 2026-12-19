import { Fragment, useEffect, useState } from "react";
import { Activity, ChevronLeft, ChevronRight, Cloud, Database, Pause, Play, Server, ShieldCheck, TriangleAlert, Zap } from "lucide-react";
import {
  KILL_SWITCH_KEYS, KILL_SWITCH_LABELS, buildDegradedSystemHealth, estimateIdleCost,
  type SystemHealth
} from "@passshift/shared";
import "./pipeline.css";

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
    id: "edge", label: "Edge delivery", handoff: "routes",
    nodes: [
      { id: "edge", label: "CloudFront + S3", sub: "Private site + audio (OAC)", layer: "edge" },
      { id: "browser", label: "Browser UI (PWA)", sub: "Tabs · offline tunnel cache", layer: "edge" }
    ]
  },
  {
    id: "schedule", label: "Scheduled ingest", handoff: "publish",
    nodes: [
      { id: "schedule", label: "EventBridge Scheduler", sub: "Every 6h · decoupled ingest", layer: "schedule" },
      { id: "sfn", label: "Step Functions", sub: "Retry · fence · LKG publish", layer: "schedule" }
    ]
  },
  {
    id: "api", label: "Read path", handoff: "evidence",
    nodes: [
      { id: "api", label: "API Gateway + Lambda", sub: "Throttled reads · /api/*", layer: "api" },
      { id: "db", label: "DynamoDB + S3", sub: "LATEST + sealed evidence", layer: "api" }
    ]
  },
  {
    id: "ai", label: "Guarded AI", handoff: "controls",
    nodes: [
      { id: "rules", label: "Rules engine", sub: "Snowfall + vehicle limits", layer: "ai" },
      { id: "bedrock", label: "Bedrock + guardrails", sub: "Phrasing only · switchable", layer: "ai" },
      { id: "verifier", label: "Numeric verifier", sub: "Checks numbers + verdicts", layer: "ai" },
      { id: "polly", label: "Polly speech", sub: "Kajal / Aditi · S3 cache", layer: "ai" }
    ]
  },
  {
    id: "finops", label: "Cost & safety", handoff: "",
    nodes: [
      { id: "finops", label: "SSM kill-switches", sub: "Bedrock · Polly · hazards", layer: "finops" },
      { id: "alarms", label: "CloudWatch alarms", sub: "5XX · daily cap · retries", layer: "finops" }
    ]
  }
];

const STEPS: ArchStep[] = [
  {
    id: "edge", kicker: "Layer 1 · Delivery", title: "CloudFront + Private S3 (OAC)",
    summary: "Global edge delivers the PassShift PWA, cached Polly audio and API routes from a private, versioned S3 bucket using Origin Access Control.",
    bullets: ["Private S3 bucket blocks all public access; CloudFront signs origin requests with OAC.", "Hashed assets are immutable; audio playback uses short-lived presigned URLs.", "The PWA caches the offline shell and tunnel brief; it never fakes live road status."],
    nodes: ["edge", "browser"], icon: Cloud
  },
  {
    id: "schedule", kicker: "Layer 2 · Scheduled ingest", title: "EventBridge Scheduler → Step Functions",
    summary: "Visitors never hit upstream weather providers. A scheduled workflow fetches ECMWF runs, retries 429s, enforces fences and publishes atomically.",
    bullets: ["EventBridge starts ingestion every 6 hours; the DLQ captures delivery failures.", "FetchForecast retries 429/timeout with Step Functions backoff, then MarkStaleLKG preserves the last known good forecast.", "ComputeAndPublish writes one DynamoDB transaction with conditional head fencing and immutable S3 evidence keys."],
    nodes: ["schedule", "sfn", "db"], icon: Zap
  },
  {
    id: "api", kicker: "Layer 3 · Read path", title: "API Gateway + Throttling + Lambda + DynamoDB",
    summary: "The API Lambda serves the latest verified decision, evidence artifacts and brief audio with route throttling, cooldowns and no client-supplied keys.",
    bullets: ["DynamoDB single-table design stores LATEST, RUN history and isolated replay sessions; S3 stores raw and sealed diff artifacts.", "Route throttles protect ingest, audio and watch endpoints; cooldown rows prevent bursts by IP hash.", "Replay sessions reuse immutable fixtures; 429, out-of-order fence and concurrent race proofs run in isolated partitions."],
    nodes: ["edge", "api", "db"], icon: Server
  },
  {
    id: "ai", kicker: "Layer 4 · Guarded AI", title: "Deterministic Rules → Bedrock Guardrails → Verifier → Polly",
    summary: "The copilot never invents weather numbers. Deterministic intent parsing and corridor-1 rules create ground truth before any LLM phrasing is allowed.",
    bullets: ["Stage 1 parses English, Hindi and Hinglish intents locally; LOG_HAZARD_REPORT produces a real client mutation action.", "Stage 2 asks Bedrock only to phrase the groundTruth JSON under guardrails; any error falls back to deterministic templates.", "Stage 3 checks every numeric token against the ground truth and rejects flipped verdict polarity; Stage 4 synthesizes Kajal/Aditi brief speech through Polly with an S3 hash cache, and ENABLE_POLLY gates this brief audio path as well as Copilot speech."],
    nodes: ["rules", "bedrock", "verifier", "polly", "browser"], icon: ShieldCheck
  },
  {
    id: "finops", kicker: "Layer 5 · Cost & safety controls", title: "FinOps & Kill-Switch Controls",
    summary: "SSM kill-switches, DynamoDB-enforced daily caps and CloudWatch alarms keep the stack inside Free Tier guardrails and allow instant degradation.",
    bullets: ["SSM parameters toggle ENABLE_BEDROCK, ENABLE_POLLY and ENABLE_HAZARD_WRITES without a deploy; ENABLE_POLLY gates Polly speech for both brief audio and Copilot.", "Daily request/token caps are counted and enforced in DynamoDB (BUDGET#DAILY#<IST date> / COUNTERS) before paid Bedrock phrasing or Polly speech calls run; hazard reports expire via a 6-hour TTL.", "CloudWatch alarms cover 5XX spikes, 429 bursts, Lambda errors/duration, DynamoDB throttles, the DailyBudgetCapExceeded daily cap alarm, Step Functions failures and delivery DLQ. There is no monthly billing alarm; the low-traffic cost table is a planning estimate, not a bill."],
    nodes: ["finops", "alarms", "polly"], icon: Activity
  }
];

function stepIndexForNode(layer: string) {
  const index = STEPS.findIndex(step => step.id === layer);
  return index < 0 ? 0 : index;
}

export function ArchitectureFinOps() {
  const [step, setStep] = useState(0);
  const [auto, setAuto] = useState(false);
  const [health, setHealth] = useState<SystemHealth | null>(null);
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
        const data = await response.json() as SystemHealth;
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
  const enabledSwitches = health ? KILL_SWITCH_KEYS.filter(key => health.killSwitches[key]).length : 0;
  const ActiveIcon = activeStep.icon;

  return <section className="panel archFinOps" aria-label="AWS architecture and FinOps walkthrough" data-active-layer={activeStep.id} data-step-index={step}>
    <div className="archHead">
      <div>
        <h2>AWS architecture</h2>
        <p>Ingest, read path, guarded AI and cost controls across five stages.</p>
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
          <div className="healthCell" data-metric="budget" data-remaining-pct={health.budget.remainingPct}>
            <small>Daily budget remaining</small>
            <b>{health.budget.remainingPct}%</b>
            <span>{health.budget.requestsUsed.toLocaleString("en-US")} / {health.budget.requestsCap.toLocaleString("en-US")} requests · {health.budget.tokensUsed.toLocaleString("en-US")} / {health.budget.tokensCap.toLocaleString("en-US")} tokens</span>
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
