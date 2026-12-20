import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Play, RotateCcw } from "lucide-react";
import { windows } from "@passshift/shared/driver";
import { Bhalu } from "./Bhalu";
import { DDMA_ORDER_URL } from "./roadAdvisory";
import { runGuardianReplay, type GuardianProof } from "./guardianReplay";
import "./prove-it.css";

export function ProveIt() {
  const [proof, setProof] = useState<GuardianProof | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
      inFlight.current = false;
    };
  }, []);

  async function startReplay() {
    if (inFlight.current) return;
    inFlight.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError("");
    setProof(null);
    setProgress("Starting isolated AWS replay…");
    try {
      const result = await runGuardianReplay(label => {
        if (!controller.signal.aborted && mounted.current) setProgress(label);
      }, controller.signal);
      if (controller.signal.aborted || !mounted.current) return;
      setProof(result);
      setProgress("Replay completed. Live data was not changed.");
    } catch (cause) {
      if (controller.signal.aborted || !mounted.current) return;
      setError(cause instanceof Error && cause.message ? cause.message : "The AWS replay could not be completed.");
      setProgress("");
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      inFlight.current = false;
      if (mounted.current) setRunning(false);
    }
  }

  const alternative = proof && proof.alternativeSlot !== null
    ? windows[proof.alternativeSlot]
    : undefined;

  return <section id="prove-it" className="prove-it" aria-labelledby="prove-it-title">
    <div className="prove-it-head">
      <div className="prove-it-mascot" aria-hidden="true">
        <Bhalu size={60} alert={proof !== null}/>
      </div>
      <div className="prove-it-heading">
        <h2 id="prove-it-title">Prove it yourself</h2>
        <p className="prove-it-subtitle">Historical replay · 10 Dec 2026 · Manali → Sissu · 2WD</p>
      </div>
    </div>

    <p className="prove-it-copy">
      Run an isolated historical replay on real AWS. It sends no email and leaves Live untouched.
    </p>

    <div className="prove-it-actions">
      <button type="button" className="prove-it-cta" onClick={() => void startReplay()} disabled={running} aria-busy={running}>
        <Play size={16} aria-hidden="true"/>
        {running ? "Running AWS replay…" : "Run AWS replay"}
      </button>
    </div>

    <p className="prove-it-progress" role="status" aria-live="polite">{progress}</p>

    {error && <div className="prove-it-error" role="alert">
      <span>{error}</span>
      <button type="button" className="prove-it-retry" onClick={() => void startReplay()} disabled={running}>
        <RotateCcw size={14} aria-hidden="true"/>Retry
      </button>
    </div>}

    {proof && <div className="prove-it-result">
      <h3>What the replay proved</h3>
      <ol className="prove-it-steps">
        <li>
          <strong>Weather revised.</strong> {proof.beforeSnow} → {proof.afterSnow} cm · {proof.before} → {proof.after} · 05:30 IST
        </li>
        <li>
          <strong>Bhalu alert captured.</strong>{" "}
          {alternative
            ? <>Later weather GO window: {alternative.time} IST.</>
            : <>No later weather GO window on this date.</>}
        </li>
        <li>
          <strong>2WD tourist access restricted even with better weather.</strong>{" "}
          <a href={DDMA_ORDER_URL} target="_blank" rel="noopener noreferrer">
            DDMA order paragraph 3 <ArrowUpRight size={14} aria-hidden="true"/>
          </a>
          {proof.orderVerified && <span className="prove-it-hash">Order hash checked</span>}
        </li>
      </ol>

      <details className="prove-it-receipt">
        <summary>AWS receipt</summary>
        <dl className="prove-it-facts">
          <div><dt>Execution ID</dt><dd><code>{proof.executionArn.split(":").at(-1)}</code></dd></div>
          <div><dt>Status</dt><dd><span className="prove-it-succeeded">SUCCEEDED</span></dd></div>
          <div><dt>Replay ID</dt><dd><code>{proof.replayId}</code></dd></div>
          <div><dt>Alert message (raw)</dt><dd className="prove-it-message">{proof.message}</dd></div>
          <div><dt>DynamoDB change</dt><dd>Signal {proof.before} → {proof.after} in the isolated replay partition</dd></div>
          <div><dt>Digest</dt><dd><code>{proof.digest}</code></dd></div>
          <div><dt>S3 key</dt><dd><code>{proof.artifactKey}</code></dd></div>
          <div><dt>Run</dt><dd><code>{proof.runTimeUtc}</code></dd></div>
        </dl>
        <a
          className="prove-it-status-link"
          href={`/v1/ingest/status?executionArn=${encodeURIComponent(proof.executionArn)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Inspect execution status <ArrowUpRight size={14} aria-hidden="true"/>
        </a>
      </details>
    </div>}
  </section>;
}
