import { useEffect, useId, useRef, useState } from "react";
import { windows } from "@passshift/shared/driver";
import { displaySignalReason } from "@passshift/shared";
import { verifyArchive } from "./api";
import { Check, ChevronDown, ChevronRight, Copy, Cloud, CloudDownload, ShieldCheck, ShieldX, TimerReset, Zap } from "lucide-react";
import { formatFreshness, formatRunIST } from "@passshift/shared/traveler";
import type { Corridor } from "./useCorridor";
import { isAwsExecutionArn, receiptState } from "./receipt";
import { JsonViewer, type Kind } from "./Details";
import { RunReading } from "./Evidence";
import { returnTrap } from "@passshift/shared/driver";

export function ProofReceipt({model,openProof}:{model:Corridor;openProof:()=>void}) {
  return <Receipt key={model.head?.s3DiffKey+":"+model.slot+":"+model.baseline?.decisionDigest} model={model} openProof={openProof}/>;
}
function Receipt({model,openProof}:{model:Corridor;openProof:()=>void}) {
  const {head,baseline,execution,minutes,session,dated,mode,outcome,busy,error,now} = model;
  const [open,setOpen] = useState(false);
  const [check,setCheck] = useState("");
  const detailsId = useId();
  const state = receiptState({mode,head,execution,outcome,busy,error});
  const run = head ? formatRunIST(head.runTimeUtc) : undefined;
  const live = mode==="LIVE";
  const headline = state.confirmed ? (live ? "Forecast verified" : "Recorded replay")
    : state.key==="STALE" ? "Stale forecast" : state.key==="FENCE" ? "Fence held"
    : state.key==="LOADING" ? "Loading forecast" : "Forecast receipt";
  const freshness = head ? (live ? formatFreshness(head.publishedAtUtc, now, "Published") : run!.date+" · "+run!.time+" IST") : "";
  async function verify() {
    if (!head || !baseline) return;
    if (state.local) {
      setCheck("Local fixture preview · AWS S3 verification unavailable");
      return;
    }
    setCheck("Checking S3…");
    try {
      const result=await verifyArchive(head,baseline,session,dated);
      setCheck(result.match ? "S3 SHA-256 match" : "S3 SHA-256 mismatch");
    } catch {
      setCheck("S3 verification unavailable");
    }
  }
  const publishedAt = head ? new Date(head.publishedAtUtc).toLocaleString("en-GB",{timeZone:"Asia/Kolkata"})+" IST" : "";
  return <section className="trustReceipt" aria-label="Forecast receipt" data-state={state.key}>
    <div className="receiptSummary">
      <span className="receiptMark" aria-hidden="true"><ShieldCheck size={16}/></span>
      <span className="receiptHeadline">
        <b>{headline}</b>
        {head && <span>{run!.utc.slice(0,3)} run · {freshness}</span>}
      </span>
      <span className="receiptState" data-state={state.key}><i aria-hidden="true"/>{state.label}</span>
      <button type="button" className="receiptDisclosure" aria-expanded={open} aria-controls={detailsId} onClick={()=>setOpen(!open)}>
        {open ? "Hide receipt" : "View receipt"}<ChevronDown size={15} aria-hidden="true"/>
      </button>
    </div>
    {open && <div className="receiptDetails" id={detailsId}>
      {head ? <>
        <dl className="receiptFacts">
          <div><dt>Publication time</dt><dd>{publishedAt}{head.isStale && " · Stale"}</dd></div>
          <div><dt>Model run</dt><dd>{run!.date} · {run!.time} IST <small>{run!.utc.slice(0,3)}</small></dd></div>
          <div><dt>Freshness</dt><dd>{live ? minutes+" min since publication" : "Recorded replay · processed on AWS"}</dd></div>
          <div className="receiptWide"><dt>Publication ARN</dt><dd><Identifier label="publication ARN" value={head.executionArn}/></dd></div>
          <div className="receiptWide"><dt>S3 snapshot key</dt><dd><Identifier label="S3 snapshot key" value={head.s3RawKey}/></dd></div>
          <div className="receiptWide"><dt>S3 diff key</dt><dd><Identifier label="S3 diff key" value={head.s3DiffKey}/></dd></div>
        </dl>
        {head.isStale && <p className="receiptWarning" role="status">Stale warning: {head.staleReason ?? "updates are delayed"}. The last verified forecast is retained.</p>}
        {!live && <p className="receiptNote">Recorded replay · historical model runs re-evaluated for planning, not live weather.</p>}
        {!state.confirmed && <p className="receiptNote">{state.local ? "Local fixture preview — publication is not confirmed on AWS." : "Publication has not been confirmed against an AWS execution."}</p>}
        <div className="receiptActions">
          <button type="button" className="receiptAction" disabled={!baseline?.decisionDigest || !!busy || check.startsWith("Checking")} onClick={()=>void verify()}>Check receipt</button>
          <span role="status" className="receiptCheck">{check || (baseline?.decisionDigest ? "Sealed evidence ready to verify" : "Sealed evidence unavailable")}</span>
          <button type="button" className="receiptAction receiptOpenLog" onClick={openProof}>Open Expedition Log <ChevronRight size={15} aria-hidden="true"/></button>
        </div>
      </> : <p className="receiptNote">{busy ? "Waiting for a verified forecast…" : "No verified forecast is available to inspect."}</p>}
    </div>}
  </section>;
}

function DemoWalkthrough({model}:{model:Corridor}) {
  const {head,choices,mode,select,busy}=model;
  const [step,setStep]=useState(0);
  const scenario = head?.windows[choices?.single ?? 0];
  const better = choices?.history===undefined ? undefined : head?.windows[choices.history];
  const later = better && head?.windows.find(window=>window.slot>better.slot);
  const steps = ["Forecast history","Crossing recommendation","Return planning","Published evidence"];
  return <details className="evidenceDemo">
    <summary>Demo walkthrough · Read-only published forecast</summary>
    <p>Explore saved forecasts without starting an ingestion. This is a weather planning demonstration.</p>
    <div className="demoActions">
      <button disabled={!!busy || mode==="REPLAY"} onClick={()=>{setStep(0);void select("REPLAY");}}>Open saved Replay</button>
      <button disabled={!!busy || mode==="WHIPSAW"} onClick={()=>{setStep(0);void select("WHIPSAW");}}>Open saved Whipsaw</button>
    </div>
    {head && scenario ? <>
      <b>{steps[step]} · {step+1} of {steps.length}</b>
      {step===0 && <><p>{windows[scenario.slot]!.time} IST crossing · {scenario.windowDate} · Measured forecast changes</p><RunReading forecast={scenario}/></>}
      {step===1 && <p>Latest only suggests {choices?.single===undefined ? "no eligible crossing" : windows[choices.single]!.time+" IST"}. With history, {better ? windows[better.slot]!.time+" IST · "+better.signal : "no recommended crossing is available"}.
        {choices && !choices.agrees && " The history changes the ranking."}</p>}
      {step===2 && <p>{better && later ? windows[later.slot]!.time+" IST return · "+later.signal+". "+returnTrap(better,later).text : "No later same-day return for the recommended crossing is available."}</p>}
      {step===3 && <><p>Saved publication ARN</p><Identifier label="demo publication ARN" value={head.executionArn}/><p>Use the published-head receipt and S3 verification above to inspect the actual publication.</p></>}
      <div className="demoActions"><button disabled={step===0} onClick={()=>setStep(step-1)}>Previous step</button>
        <button disabled={step===steps.length-1} onClick={()=>setStep(step+1)}>Next step</button></div>
    </> : <p role="status">{busy || "No saved publication is available. Choose a saved replay."}</p>}
    <details>
      <summary>Resilience scenarios · Simulated expected outcomes</summary>
      <p>Illustrative state transitions for review. Current AWS results appear in the execution proof and test bench.</p>
      <ul>
        <li>Upstream timeout → retry exhausted → last verified forecast retained, marked stale.</li>
        <li>Forecast validation failure → publication rejected → previous head preserved.</li>
        <li>Concurrent publisher → competing write rejected → one published head.</li>
        <li>Snapshot SHA-256 mismatch → receipt fails verification → investigate stored evidence.</li>
        <li>Worsening suitability → updated forecast changes the recommendation → review both legs.</li>
      </ul>
    </details>
  </details>;
}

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
      const denied = last && (output?.status === "REJECTED_OUT_OF_ORDER" || output?.status === "REJECTED_CONCURRENT_HEAD");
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
    <strong className="proofStamp">{from.utc.slice(0,3)} REJECTED · {to.utc.slice(0,3)} HEAD HELD</strong>
  </div>;
}

function DecisionProof({model,original}:{model:Corridor;original:()=>void}) {
  const {head,baseline,slot,adjusted,vehicle,session} = model;
  const [verification,setVerification] = useState<Awaited<ReturnType<typeof verifyArchive>>>();
  const [state,setState] = useState("");
  const window = windows[slot]!;
  if (!baseline || !head) return null;
  const published = head;
  const active = baseline;
  const evidence = baseline.evidence;
  async function verify() {
    setState("Checking raw forecasts and S3 evidence…");
    setVerification(undefined);
    try {
      setVerification(await verifyArchive(published,active,session,model.dated));
      setState("");
    } catch (error) {
      setState(error instanceof Error ? error.message : "Evidence unavailable");
    }
  }
  return <div className="decisionProof">
    <div className="evidenceTitle">
      <strong>{window.time} IST · {baseline.signal} · {displaySignalReason(baseline)}</strong>
      <button disabled={!baseline.decisionDigest || state.startsWith("Checking")} onClick={verify}>Verify in browser</button>
    </div>
    {!baseline.decisionDigest && <p>Sealed evidence is unavailable for this publication.</p>}
    <div role="status">{state}{verification && <>
      <strong className="proofStamp" data-ok={verification.match}>{verification.match ? "LOCAL === S3 · SHA-256 MATCH" : "SHA-256 MISMATCH"}</strong>
      <p>Local <code>{verification.local.slice(0,12)}…</code> · S3 <code>{verification.archive.slice(0,12)}…</code></p>
    </>}</div>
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
  function test(action:"fault" | "fence" | "race") {
    const proof = panel.current;
    if (proof && proof.getBoundingClientRect().top < 0) {
      proof.scrollIntoView({block:"start", behavior:matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
    }
    void act(action);
  }
  const testsEnabled = mode === "REPLAY";
  const attempted = execution?.output?.attemptedRunTimeUtc;
  const current = execution?.output?.currentRunTimeUtc;
  const rateRetries = trigger?.failures?.filter(error=>error==="UpstreamRateLimitError").length ?? 0;
  const raceWinner = model.raceStates.find(lane=>lane.output?.status==="PUBLISHED");
  const raceLoser = model.raceStates.find(lane=>lane.output?.status==="REJECTED_CONCURRENT_HEAD");
  const verifiedRace = raceWinner && raceLoser && raceWinner.executionArn===head?.executionArn;
  const local = !!head && !isAwsExecutionArn(head.executionArn);
  const banner = busy || notice || (local ? "Local fixture preview · execution steps are simulated, not an AWS run." :
    outcome==="PUBLISHED" ? "The verified forecast was published to DynamoDB." :
    outcome==="STALE_LKG" ? "The last verified forecast is still available for review." :
    outcome==="UNAVAILABLE" ? "No published forecast is available." : "Inspect the stored forecast and workflow outcome.");
  return <section className="panel proof" ref={panel}>
    <div className="proofToggle flex items-center w-full">
      <Cloud size={22}/> <h2>Expedition Log</h2>
      {session && <span className="sessionPill">Isolated test session · {session.slice(0,8)}</span>}
      <span className={"outcome " + (local ? "UNCONFIRMED" : outcome)} role="status">{local ? "LOCAL FIXTURE" : outcome}</span>
    </div>
    <div className="workflowSummary">
      <p className="outcomeBanner" role="status">{banner}</p>
      <Pipeline execution={execution}/>

    </div>
    <div className="detail proofColumns">
      <section className="metadata">
        <h3>Published Head</h3>
        {head && <DecisionProof key={head.s3DiffKey+head.slot} model={model} original={()=>setView("original")}/>}
        <dl>
          <div><dt>Publication ARN</dt><dd className="headArn">{head ?
            <Identifier label="publication ARN" value={head.executionArn}/> : "Awaiting publication"}</dd></div>
          <div><dt>DynamoDB Fence</dt><dd>{head?.runTimeUtc ?? "—"} · Only newer model runs can replace this one.</dd></div>
          {head && (["snapshot","diff"] as const).map(kind => <div key={kind}>
            <dt>S3 {kind === "snapshot" ? "Snapshot" : "Diff"}
              <button disabled={!!busy} className="inspect" aria-label={"View S3 " + kind + " JSON"}
                onClick={() => setView(kind)}>View S3 {kind} JSON</button>
            </dt>
            <dd><Identifier label={"S3 "+kind+" key"} value={kind === "snapshot" ? head.s3RawKey : head.s3DiffKey}/></dd>
          </div>)}
          <div><dt>Polly S3 cache</dt><dd>{cache || "Play a brief to check the cache"}</dd></div>
          <div><dt>AWS publication</dt><dd>{head ? new Date(head.publishedAtUtc).toLocaleString("en-GB",{timeZone:"Asia/Kolkata"}) +
            " IST · " + (mode==="LIVE" ? minutes+" min ago" : local ? "Local fixture replay" : "Replay processed on AWS") +
            (head.isStale ? " · STALE_LKG · " + head.staleReason : "") : "—"}</dd></div>
        </dl>
        <p className="architecturePills" aria-label="Planned AWS architecture">Planned · CloudFront OAC · Graviton2 arm64 · X-Ray · API Throttling</p>
      </section>
      <section className="metadata">
      <h3>Invariant Test Bench</h3>
      {trigger ? <div><b>Last Trigger ARN</b><Identifier label="trigger ARN" value={trigger.executionArn}/></div> :
        <p>{model.raceStates.length ? "Last trigger started two concurrent executions." : "Viewing a saved publication."}</p>}
      <div className="proofButtons flex flex-wrap gap-2">
        {mode!=="LIVE" && <button disabled={!!busy} onClick={()=>act("play")}>Replay 3 runs on AWS Step Functions</button>}
        {mode==="LIVE" && <button onClick={()=>act("live")} disabled={!!busy}><CloudDownload size={16}/>Run live ECMWF ingest</button>}
        <button onClick={()=>test("fault")} disabled={!testsEnabled || !!busy}><Zap size={16}/>Inject upstream 429 fault</button>
        <button onClick={()=>test("fence")} disabled={!testsEnabled || !head || !!busy}><ShieldCheck size={16}/>Test out-of-order run</button>
        <button onClick={()=>test("race")} disabled={!testsEnabled || !!busy}>Test concurrent race</button>
      </div>
      <p className="testCue">
        <TimerReset className="shrink-0" size={15}/>
        <span>Fault &amp; fencing tests run in isolated Replay partitions (<code>MODE#FAULT_TEST</code>).
          {!testsEnabled && " Switch to Replay to run."}</span>
        {!testsEnabled && <button className="primary" disabled={!!busy} onClick={()=>select("REPLAY")}>Switch to Replay</button>}
      </p>
      {outcome==="STALE_LKG" && head?.isStale && rateRetries>0 && <strong className="proofStamp">{`429 FAILED ${rateRetries}× · LKG HELD`}</strong>}
      {outcome === "REJECTED_OUT_OF_ORDER" && execution?.output?.errorCode === "ConditionalCheckFailedException"
        && attempted && current && current === head?.runTimeUtc &&
        <Fence key={execution.executionArn} attempted={attempted} current={current}/>}
      {model.raceStates.length>0 && <div className="raceLanes" aria-label="Concurrent executions">
        {model.raceStates.map((lane,index)=><div key={lane.executionArn}>
          <strong>Execution {index+1} · {lane.output?.status ?? lane.status}</strong>
          <Identifier label={"race execution "+(index+1)+" ARN"} value={lane.executionArn}/>
          <Pipeline execution={lane}/>
        </div>)}
        <b>DynamoDB fence</b>
        {verifiedRace && <strong className="proofStamp" data-ok="true">CONCURRENT WRITE REJECTED</strong>}
      </div>}
      </section>
    </div>
    <DemoWalkthrough model={model}/>
    {view && head && <JsonViewer key={head.executionArn + view} head={head} kind={view} close={() => setView(undefined)}/>}
  </section>;
}
