import { useEffect, useId, useRef, useState } from "react";
import { windows } from "@passshift/shared/driver";
import { displaySignalReason } from "@passshift/shared";
import { verifyArchive } from "./api";
import { Check, ChevronDown, ChevronRight, Copy, Cloud, CloudDownload, ShieldCheck, TimerReset, Zap } from "lucide-react";
import { formatFreshness, formatRunIST } from "@passshift/shared/traveler";
import type { Corridor } from "./useCorridor";
import { isAwsExecutionArn, receiptState } from "./receipt";
import { JsonViewer, type Kind } from "./Details";
import { RunReading } from "./Evidence";
import { returnTrap } from "@passshift/shared/driver";
import { ExecutionWaterfall, PredicateDiffCard } from "./InstrumentViews";
import { executionWaterfall } from "./instruments";

function ReceiptPath({local}:{local:boolean}) {
  return <figure className="receiptPath" aria-label={local ? "Local forecast preview" : "Forecast verification path"}>
    <svg viewBox="0 0 336 64" aria-hidden="true">
      <path d="M54 32H282" stroke="#93adbf" strokeDasharray="4 4" strokeWidth="1.5"/>
      <path d="m102 28 5 4-5 4m122-8 5 4-5 4" stroke="#4c738e" fill="none" strokeWidth="2"/>
      {[48,168,288].map(x=><circle key={x} cx={x} cy="32" r="24" fill="#e1ecf3"/>)}
      <circle cx="55" cy="26" r="8" fill="#ffbf69"/>
      <g fill="white" stroke="#163c56" strokeWidth="1.8" strokeLinejoin="round">
        <path d="M39 42a6 6 0 1 1 0-12 9 9 0 0 1 17 2 5 5 0 1 1 0 10Z"/>
        <path d="M155 24v16c0 8 26 8 26 0V24Z"/>
        <ellipse cx="168" cy="24" rx="13" ry="5"/>
        <path d="M155 32c0 7 26 7 26 0" fill="none"/>
        <rect x="274" y="21" width="28" height="22" rx="3"/>
        <path d="M274 27h28m-17 3-2 10m10-10-2 10m-11-7h16m-17 4h16"/>
      </g>
    </svg>
    <figcaption><span>Forecast</span><span>{local ? "Local copy" : "S3 archive"}</span><span>Browser hash</span></figcaption>
  </figure>;
}

export function ProofReceipt({model,openProof,embedded=false}:{model:Corridor;openProof?:(()=>void)|undefined;embedded?:boolean}) {
  return <Receipt key={model.head?.s3DiffKey+":"+model.slot+":"+model.baseline?.decisionDigest} model={model} openProof={openProof} embedded={embedded}/>;
}
function Receipt({model,openProof,embedded=false}:{model:Corridor;openProof?:(()=>void)|undefined;embedded?:boolean}) {
  const {head,baseline,execution,minutes,session,dated,mode,outcome,busy,error,now} = model;
  const [open,setOpen] = useState(embedded);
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
      setCheck("Local preview · S3 verification unavailable");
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
  return <section className={"trustReceipt" + (embedded ? " trustReceiptEmbedded" : "")} aria-label="Forecast receipt" data-state={state.key}>
    <div className="receiptSummary">
      <span className="receiptMark" aria-hidden="true"><ShieldCheck size={16}/></span>
      <span className="receiptHeadline">
        <b>{headline}</b>
        {head && <span>{run!.utc.slice(0,3)} run · {freshness}</span>}
      </span>
      <span className="receiptState" data-state={state.key}><i aria-hidden="true"/>{embedded && state.local ? "Local preview" : state.label}</span>
      {!embedded && <button type="button" className="receiptDisclosure" aria-expanded={open} aria-controls={detailsId} onClick={()=>setOpen(!open)}>
        {open ? "Hide receipt" : "View receipt"}<ChevronDown size={15} aria-hidden="true"/>
      </button>}
    </div>
    {(open || embedded) && <div className={"receiptDetails" + (embedded ? " receiptDetailsEmbedded" : "")} id={detailsId}>
      {head ? <>
        <ReceiptPath local={state.local}/>
        <dl className="receiptFacts">
          <div><dt>Publication time</dt><dd>{publishedAt}{head.isStale && " · Stale"}</dd></div>
          <div><dt>Model run</dt><dd>{run!.date} · {run!.time} IST <small>{run!.utc.slice(0,3)}</small></dd></div>
          <div><dt>Freshness</dt><dd>{live ? minutes+" min since publication" : state.confirmed ? "Recorded replay · processed on AWS" : state.local ? "Local replay" : "Unverified replay"}</dd></div>
          <div className="receiptWide"><dt>Publication ARN</dt><dd><Identifier label="publication ARN" value={head.executionArn}/></dd></div>
          <div className="receiptWide"><dt>S3 snapshot key</dt><dd><Identifier label="S3 snapshot key" value={head.s3RawKey}/></dd></div>
          <div className="receiptWide"><dt>S3 diff key</dt><dd><Identifier label="S3 diff key" value={head.s3DiffKey}/></dd></div>
        </dl>
        {head.isStale && <p className="receiptWarning" role="status">Stale warning: {head.staleReason ?? "updates are delayed"}. The last verified forecast is retained.</p>}
        {!live && <p className="receiptNote">Recorded replay · historical model runs re-evaluated for planning, not live weather.</p>}
        {!state.confirmed && <p className="receiptNote">{state.local ? "Local fixture preview — publication is not confirmed on AWS." : "Publication has not been confirmed against an AWS execution."}</p>}
        <div className="receiptActions">
          {!state.local && <>
            <button type="button" className="receiptAction" disabled={!baseline?.decisionDigest || !!busy || check.startsWith("Checking")} onClick={()=>void verify()}>Check receipt</button>
            <span role="status" className="receiptCheck">{check || (baseline?.decisionDigest ? "Sealed evidence ready to verify" : "Sealed evidence unavailable")}</span>
          </>}
          {!embedded && openProof && <button type="button" className="receiptAction receiptOpenLog" onClick={openProof}>Open Expedition Log <ChevronRight size={15} aria-hidden="true"/></button>}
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
      const [result] = await Promise.all([
        verifyArchive(published,active,session,model.dated),
        new Promise<void>(resolve=>setTimeout(resolve,matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 350))
      ]);
      setVerification(result);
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
    <div role="status" className="proofResult" aria-busy={state.startsWith("Checking")}>{state}{verification && <>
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
  const demoControls = import.meta.env.VITE_ENABLE_DEMO_CONTROLS === "true";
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
  const raceAttempted = raceLoser?.output?.attemptedRunTimeUtc ?? head?.runTimeUtc;
  const raceCurrent = raceLoser?.output?.currentRunTimeUtc ?? head?.runTimeUtc;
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
      <ExecutionWaterfall execution={execution} replay={mode!=="LIVE"} live={mode==="LIVE"}/>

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
      {demoControls ? <>
        {trigger ? <div><b>Last Trigger ARN</b><Identifier label="trigger ARN" value={trigger.executionArn}/></div> :
          <p>{model.raceStates.length ? "Last trigger started two concurrent executions." : "Viewing a saved publication."}</p>}
        <div className="proofButtons flex flex-wrap gap-2">
          {mode!=="LIVE" && <button disabled={!!busy} onClick={()=>act("play")}>{local ? "Replay 3 sample runs" : "Replay 3 runs on AWS Step Functions"}</button>}
          {mode==="LIVE" && <button onClick={()=>act("live")} disabled={!!busy}><CloudDownload size={16}/>{local ? "Run sample update" : "Run live ECMWF ingest"}</button>}
          {testsEnabled && <>
            <button onClick={()=>test("fault")} disabled={!!busy}><Zap size={16}/>Inject upstream 429 fault</button>
            <button onClick={()=>test("fence")} disabled={!head || !!busy}><ShieldCheck size={16}/>Test out-of-order run</button>
            <button onClick={()=>test("race")} disabled={!!busy}>Test concurrent race</button>
          </>}
        </div>
        <p className="testCue">
          <TimerReset className="shrink-0" size={15}/>
          <span>Fault &amp; fencing tests run in isolated Replay partitions (<code>MODE#FAULT_TEST</code>).
            {!testsEnabled && " Switch to Replay to run."}</span>
          {!testsEnabled && <button className="primary" disabled={!!busy} onClick={()=>select("REPLAY")}>Switch to Replay</button>}
        </p>
      </> : <p className="testCue">Mutation and fault-injection controls are disabled in this deployment.</p>}
      {outcome==="STALE_LKG" && head?.isStale && rateRetries>0 && <strong className="proofStamp">{`429 FAILED ${rateRetries}× · LKG HELD`}</strong>}
      {outcome === "REJECTED_OUT_OF_ORDER" && execution?.output?.errorCode === "ConditionalCheckFailedException"
        && attempted && current && current === head?.runTimeUtc &&
        <PredicateDiffCard key={execution.executionArn} attempted={attempted} current={current}/>}
      {model.raceStates.length>0 && <div className="raceLanes" aria-label="Concurrent executions">
        {model.raceStates.map((lane,index)=>{
          const status = lane.output?.status ?? lane.status;
          const waterfall = executionWaterfall(lane, mode !== "LIVE");
          const graphLabel = `Execution ${index+1} ${status}: ` + waterfall.segments
            .map(segment => `${segment.label} ${segment.durationMs} milliseconds ${segment.status}`).join(", ");
          return <div className="raceLane" key={lane.executionArn} data-status={status}>
            <div className="raceLaneHead">
              <strong>Execution {index+1}</strong>
              <span className="raceOutcome">{status}</span>
            </div>
            <Identifier label={"race execution "+(index+1)+" ARN"} value={lane.executionArn}/>
            <div className="raceGraph" role="img" aria-label={graphLabel}>
              {waterfall.segments.map(segment => {
                const short = segment.label === "FetchForecast" ? "Fetch"
                  : segment.label === "ArchiveSnapshot" ? "Archive"
                  : segment.label === "ComputeAndPublish" ? "Publish"
                  : segment.label === "MarkStaleLKG" ? "LKG" : segment.label;
                return <span key={segment.id} className="raceStep" data-state={segment.status}
                  style={{ flexGrow: Math.max(1, segment.durationMs) }} title={`${segment.label} - ${segment.durationMs} ms`}>
                  <i aria-hidden="true"/><span>{short}</span>
                </span>;
              })}
            </div>
          </div>;
        })}
        <div className="raceFence">
          {verifiedRace && raceAttempted && raceCurrent
            ? <PredicateDiffCard attempted={raceAttempted} current={raceCurrent} stamp="CONCURRENT WRITE REJECTED"/>
            : <b>DynamoDB fence</b>}
        </div>
      </div>}
      </section>
    </div>
    <DemoWalkthrough model={model}/>
    {view && head && <JsonViewer key={head.executionArn + view} head={head} kind={view} close={() => setView(undefined)}/>}
  </section>;
}
