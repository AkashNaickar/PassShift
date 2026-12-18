import { useEffect, useRef, useState } from "react";
import { windows } from "@passshift/shared/driver";
import { displaySignalReason } from "@passshift/shared";
import { compareArchive } from "./api";
import { Check, Copy, Cloud, CloudDownload, ShieldCheck, ShieldX, TimerReset, Zap } from "lucide-react";
import { formatRunIST } from "@passshift/shared/traveler";
import type { Corridor } from "./useCorridor";
import { JsonViewer, type Kind } from "./Details";

function Pipeline({execution}: Pick<Corridor,"execution">) {
  if (!execution?.steps.length) return <div className="trace">Waiting for execution</div>;
  const { steps, output, failures = [] } = execution;
  const limited = failures.filter(error => error === "UpstreamRateLimitError").length;
  const other = failures.filter(error => error !== "UpstreamRateLimitError");
  return <div className="trace" aria-live="polite">
    {steps.map((step, i) => {
      const last = i === steps.length - 1;
      const fetching = step === "FetchForecast";
      const running = last && execution.status === "RUNNING";
      const stale = step === "MarkStaleLKG" && output?.status === "STALE_LKG";
      const denied = last && output?.status === "REJECTED_OUT_OF_ORDER";
      const failed = (fetching && steps.includes("MarkStaleLKG")) || denied ||
        (last && !running && output?.status !== "PUBLISHED" && output?.status !== "BACKFILLED" && !stale);
      const state = stale ? "preserved" : failed ? "refused" : running ? "pending" : "passed";
      return <span className={"node " + state} key={step + i}>
        <span className="stateIcon">{stale ? "⚠" : failed ? "✗" : running ? "…" : <Check size={15} strokeWidth={3} aria-label="Completed"/>}</span>{step}
        {fetching && limited > 0 && <strong>429 ×{limited}</strong>}
        {stale && <strong>PRESERVED</strong>}
      </span>;
    })}
    {other.length > 0 && <div className="failures">{other.join(" → ")}</div>}
  </div>;
}

function Fence({attempted, current}: {attempted:string; current:string}) {
  const from = formatRunIST(attempted);
  const to = formatRunIST(current);
  return <div className="fence" role="status">
    <span className="attempt">Attempted <b>{from.utc.slice(0,3)}</b> · {from.date}</span>
    <span aria-hidden="true">→</span>
    <span className="held">DynamoDB Fence <b>{to.utc.slice(0,3)}</b> · {to.date}</span>
    <strong><ShieldX size={16}/>DENIED · FENCE HELD</strong>
  </div>;
}

function DecisionProof({model,original}:{model:Corridor;original:()=>void}) {
  const {head,baseline,slot,adjusted,vehicle,session} = model;
  const [result,setResult] = useState("CHECKING");
  const window = windows[slot]!;
  useEffect(()=>{
    if (!head?.decisionDigest) return;
    let current = true;
    compareArchive(head,window.id,session).then(value=>{ if(current) setResult(value); })
      .catch(()=>{ if(current) setResult("UNAVAILABLE"); });
    return ()=>{ current = false; };
  },[head?.s3DiffKey,head?.decisionDigest,window.id,session]);
  if (!baseline || !head) return null;
  const evidence = baseline.evidence;
  const label = !baseline.decisionDigest ? "Legacy · rules unknown" : result === "MATCH" ?
    "S3 decision matches" : result === "MISMATCH" ? "Evidence mismatch" :
    result === "CHECKING" ? "Checking S3…" : "Evidence unavailable";
  return <div className="decisionProof">
    <div className="evidenceTitle">
      <strong>{window.time} IST · {baseline.signal} · {displaySignalReason(baseline)}</strong>
      <span role="status" className={"verification " + result}>{label}</span>
    </div>
    {adjusted && <div>{vehicle} planning adjustment → {head.signal} · {displaySignalReason(head)}</div>}
    {evidence && <details>
      <summary>{head.mode !== "LIVE" && "Re-evaluated · "}Rules {evidence.rulesVersion} · SHA-256 {baseline.decisionDigest?.slice(0,12)}…</summary>
      <p>Published forecast for {baseline.windowDate}. Vehicle adjustments and freshness are shown separately.</p>
      <dl>
        <dt>Primary rule</dt><dd>{evidence.primaryRule}</dd>
        <dt>Input digest</dt><dd>{baseline.inputDigest}</dd>
        <dt>Decision digest</dt><dd>{baseline.decisionDigest}</dd>
      </dl>
      {head.originalDiffKey && <button className="inspect" onClick={original}>View original legacy JSON</button>}
    </details>}
  </div>;
}

function Identifier({label,value}:{label:string;value:string}) {
  const [status,setStatus] = useState("");
  useEffect(()=>{
    if (!status) return;
    const id = setTimeout(()=>setStatus(""),2500);
    return ()=>clearTimeout(id);
  },[status]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("Copied");
    } catch {
      setStatus("Select the text to copy it.");
    }
  }
  return <>
    <div className="identifier">
      <code tabIndex={0}>{value}</code>
      <button aria-label={"Copy "+label} onClick={copy}>
        {status==="Copied" ? <Check size={15}/> : <Copy size={15}/>}
      </button>
    </div>
    {status && <small role="status">{status}</small>}
  </>;
}

export function Proof({ model, cache }: { model: Corridor; cache:string }) {
  const { head, busy, execution, minutes, act, notice, session, mode, select, trigger, outcome } = model;
  const [view, setView] = useState<Kind>();
  const panel = useRef<HTMLElement>(null);
  function test(action:"fault" | "fence") {
    const proof = panel.current;
    if (proof && proof.getBoundingClientRect().top < 0) {
      proof.scrollIntoView({block:"start", behavior:matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
    }
    void act(action);
  }
  const testsEnabled = mode === "REPLAY";
  const attempted = execution?.output?.attemptedRunTimeUtc;
  const current = execution?.output?.currentRunTimeUtc;
  return <section className="panel proof" ref={panel}>
    <div className="proofToggle flex items-center w-full">
      <Cloud size={22}/> <span>AWS execution proof</span>
      {session && <span className="sessionPill">Isolated test session · {session.slice(0,8)}</span>}
      <span className={"outcome " + outcome} role="status">{outcome}</span>
    </div>
    <Pipeline execution={execution}/>
    {outcome === "REJECTED_OUT_OF_ORDER" && execution?.output?.errorCode === "ConditionalCheckFailedException"
      && attempted && current && current === head?.runTimeUtc &&
      <Fence key={execution.executionArn} attempted={attempted} current={current}/>}
    <div className="detail">
      {head && <DecisionProof key={head.s3DiffKey + head.slot} model={model} original={()=>setView("original")}/>}
      <section className="metadata">
        <h3>Last Triggered Workflow</h3>
        {trigger ? <dl>
          <div><dt>Trigger ARN</dt><dd className="triggerArn"><Identifier label="trigger ARN" value={trigger.executionArn}/></dd></div>
          <div><dt>Step Functions</dt><dd>{trigger.status} · {busy || notice || "Awaiting outcome"}</dd></div>
          {attempted && <div><dt>Attempted run</dt><dd>{attempted}</dd></div>}
        </dl> : <p>Viewing a saved publication. No new workflow requested.</p>}
      </section>
      <section className="metadata">
        <h3>Published Head (LATEST)</h3>
        <dl>
          <div><dt>Publication ARN</dt><dd className="headArn">{head ?
            <Identifier label="publication ARN" value={head.executionArn}/> : "Awaiting publication"}</dd></div>
          <div><dt>DynamoDB Fence</dt><dd>{head?.runTimeUtc ?? "—"} · Only newer model runs can replace this one.</dd></div>
          {head && (["snapshot","diff"] as const).map(kind => <div key={kind}>
            <dt>S3 {kind === "snapshot" ? "Snapshot" : "Diff"}
              <button disabled={!!busy} className="inspect" aria-label={"View S3 " + kind + " JSON"}
                onClick={() => setView(kind)}>View S3 JSON</button>
            </dt>
            <dd><Identifier label={"S3 "+kind+" key"} value={kind === "snapshot" ? head.s3RawKey : head.s3DiffKey}/></dd>
          </div>)}
          <div><dt>Polly S3 cache</dt><dd>{cache || "Play a brief to check the cache"}</dd></div>
          <div><dt>AWS publication</dt><dd>{head ? new Date(head.publishedAtUtc).toLocaleString("en-GB",{timeZone:"Asia/Kolkata"}) +
            " IST · " + (mode==="LIVE" ? minutes+" min ago" : "Replay processed on AWS") +
            (head.isStale ? " · STALE_LKG · " + head.staleReason : "") : "—"}</dd></div>
        </dl>
      </section>
      <h3>Run a workflow</h3>
      <div className="proofButtons flex flex-wrap gap-2">
        {mode!=="LIVE" && <button disabled={!!busy} onClick={()=>act("play")}>Replay 3 runs on AWS Step Functions</button>}
        {mode==="LIVE" && <button onClick={()=>act("live")} disabled={!!busy}><CloudDownload size={16}/>Run live ECMWF ingest</button>}
        <button onClick={()=>test("fault")} disabled={!testsEnabled || !!busy}><Zap size={16}/>Inject upstream 429 fault</button>
        <button onClick={()=>test("fence")} disabled={!testsEnabled || !head || !!busy}><ShieldCheck size={16}/>Test out-of-order run</button>
      </div>
      <p className="testCue">
        <TimerReset className="shrink-0" size={15}/>
        <span>Fault &amp; fencing tests run in isolated Replay partitions (<code>MODE#FAULT_TEST</code>).
          {!testsEnabled && " Switch to Replay to run."}</span>
        {!testsEnabled && <button className="primary" disabled={!!busy} onClick={()=>select("REPLAY")}>Switch to Replay</button>}
      </p>
      <div className="estimate"><b>Estimated under $1/month on Free Tier</b> · Assumes 120 scheduled runs, 100 demo sessions, 100 Polly cache misses and light traffic. Actual usage varies.</div>
    </div>
    {view && head && <JsonViewer key={head.executionArn + view} head={head} kind={view} close={() => setView(undefined)}/>}
  </section>;
}
