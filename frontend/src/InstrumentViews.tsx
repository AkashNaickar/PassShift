import { Fragment, useEffect, useRef } from "react";
import { Snowflake, Wind, CloudDownload, LoaderCircle, RadioTower, WifiOff } from "lucide-react";
import { windows } from "@passshift/shared/driver";
import type { VehicleProfile } from "@passshift/shared/traveler";
import { formatRunIST } from "@passshift/shared/traveler";
import type { Head } from "./api";
import {
  CORRIDOR_SIGNAL_ZONES, dwellGap, elevationSummary, executionWaterfall, REVISION_TRACK,
  revisionTrack, snowGauge, type WaterfallInput
} from "./instruments";
import type { TunnelCacheState } from "./tunnelCache";

function Reading({value, digits}:{value:number; digits:number}) {
  const output = useRef<HTMLSpanElement>(null);
  const previous = useRef(value);
  useEffect(()=>{
    const element = output.current;
    const from = previous.current;
    previous.current = value;
    if (!element || from === value || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const start = performance.now();
    let frame = 0;
    const draw = (now:number) => {
      const t = Math.min(1, Math.max(0,(now-start)/280));
      element.textContent = (value + (from-value)*(1-t)**3).toFixed(digits);
      if (t<1) frame = requestAnimationFrame(draw);
    };
    draw(start);
    return ()=>cancelAnimationFrame(frame);
  },[value,digits]);
  return <span ref={output}>{value.toFixed(digits)}</span>;
}

export function CrossingMetrics({snow,gust}:{snow:number; gust:number}) {
  return <dl className="crossingMetrics">
    <div><dt><Snowflake size={16} aria-hidden="true"/>Portal snow</dt><dd><Reading value={snow} digits={2}/> <small>cm</small></dd></div>
    <div><dt><Wind size={17} aria-hidden="true"/>Peak gust</dt><dd><Reading value={gust} digits={1}/> <small>km/h</small></dd></div>
  </dl>;
}

export function ThresholdGauge({ snowCm, tempC, vehicle }: { snowCm: number; tempC?: number; vehicle: VehicleProfile }) {
  const gauge = snowGauge(snowCm, vehicle, tempC);
  const finiteTemp = tempC !== undefined && Number.isFinite(tempC) ? tempC : undefined;
  const tempText = finiteTemp !== undefined ? finiteTemp.toFixed(1).replace("-", "−") : "";
  const visibleMargin = gauge.signal === "HOLD"
    ? gauge.coldSnowHold && gauge.value < gauge.hold
      ? `HOLD: ${gauge.value.toFixed(2)} cm ≥ ${gauge.combinedSnowCm} cm at ${tempText}°C (cold + snow rule)`
      : "Snow has reached the HOLD level."
    : gauge.signal === "CAUTION"
      ? gauge.value >= gauge.caution ? "Snow is in the caution range." : `Cold caution: portal air ${tempText}°C is at or below ${gauge.coldCautionC}°C.`
      : "Snow and temperature are within the GO range.";
  const label = `Snow and temperature threshold gauge. Portal snow ${gauge.value.toFixed(2)} cm${finiteTemp !== undefined ? `, portal air ${tempText}°C` : ""}, current signal ${gauge.signal}. Snow thresholds: CAUTION at ${gauge.caution.toFixed(2)} cm, HOLD at ${gauge.hold.toFixed(2)} cm. Cold + snow HOLD at ${gauge.combinedSnowCm} cm or more with air ${gauge.combinedTempC}°C or colder. Cold CAUTION at air ${gauge.coldCautionC}°C or colder. ${visibleMargin}`;
  return <div className="thresholdGauge" role="img" aria-label={label} data-vehicle={vehicle} data-signal={gauge.signal}>
    <strong className="snowLimitHeading">Portal snow · {vehicle==="2WD"?"2WD":"4×4"}{finiteTemp !== undefined && <> · {tempText}°C</>}</strong>
    <div className="thresholdPlot" aria-hidden="true">
      <div className="thresholdTrack">
        <span className="thresholdFill" style={{ transform: "scaleX(" + gauge.valuePct / 100 + ")" }} />
      </div>
      {(finiteTemp === undefined || finiteTemp > gauge.coldCautionC) &&
        <span className="thresholdLimit thresholdCaution" style={{ transform: "translateX(calc(" + gauge.cautionPct + "cqw - 50%))" }}><i/><b>CAUTION</b></span>}
      <span className="thresholdLimit thresholdHold" style={{ transform: "translateX(calc(" + gauge.holdPct + "cqw - 50%))" }}><i/><b>HOLD</b></span>
      <span className="thresholdNeedle" style={{ transform: "translateX(calc(" + gauge.valuePct + "cqw - 50%))" }} />
    </div>
    <span className="thresholdMargin" aria-hidden="true">{visibleMargin}</span>
    <span className="snowLimitKey">{finiteTemp !== undefined && finiteTemp <= gauge.combinedTempC
      ? `At ${String(gauge.combinedTempC).replace("-", "−")}°C or colder, HOLD starts at ${gauge.combinedSnowCm} cm.`
      : `Snow thresholds · CAUTION at ${gauge.caution} cm · HOLD at ${gauge.hold} cm`}</span>
  </div>;
}

export function RevisionTrack({ snow }: { snow: readonly number[] }) {
  const track = revisionTrack(snow);
  const { x } = track;
  const { y, height } = REVISION_TRACK;
  const state = track.state;
  const lastIndex = track.values.length - 1;
  const label = `Snow revision track, ${track.values.length} runs: ${track.values.map(value => value.toFixed(2) + " cm").join(", ")}. ${state === "whipsaw" ? "Hidden whipsaw, " + track.swing.toFixed(2) + " cm swing" : state === "flip" ? "One-way " + (track.net >= 0 ? "surge" : "drop") : state === "flat" ? "Flat" : "Variable range"}.`;
  const arrow = (xTip: number, yTip: number, direction: 1 | -1) =>
    `${xTip},${yTip} ${xTip - direction * 5},${yTip - 3} ${xTip - direction * 5},${yTip + 3}`;
  const firstDelta = track.deltas[0] ?? 0;
  const secondDelta = track.deltas[1] ?? 0;
  return <svg className={"revisionTrack track-" + state} viewBox={`0 0 ${REVISION_TRACK.width} ${height}`} width="76" height={height}
    role="img" aria-label={label} data-track={state} data-signal={track.signal} data-swing={track.swing}>
    <title>{label}</title>
    <line className="revRail" x1={REVISION_TRACK.pad} x2={REVISION_TRACK.width - REVISION_TRACK.pad} y1={y} y2={y} />
    {state === "whipsaw" ? <>
      <line className={"revSegment " + (firstDelta < 0 ? "revDrop" : "revRise")} x1={x[0]} x2={x[1]} y1={y - 6} y2={y - 6} />
      <line className="revConnector" x1={x[1]} x2={x[1]} y1={y - 6} y2={y + 6} />
      <line className={"revSegment " + (secondDelta < 0 ? "revDrop" : "revRise")} x1={x[1]} x2={x[lastIndex]} y1={y + 6} y2={y + 6} />
      <polygon className={secondDelta < 0 ? "revArrow revDrop" : "revArrow revRise"}
        points={arrow(x[lastIndex]! + (secondDelta >= 0 ? 0.8 : -0.8), y + 6, secondDelta >= 0 ? 1 : -1)} />
      <circle className="revDot revBaseline" cx={x[0]} cy={y - 6} r="3" />
      <circle className="revDot revRing" cx={x[1]} cy={y} r="3.1" />
      <circle className="revDot revLatest" cx={x[lastIndex]} cy={y + 6} r="3.7" />
    </> : <>
      {state === "flip" && <>
        <line className="revFlipBar" x1={x[0]} x2={x[lastIndex]} y1={y} y2={y} />
        <polygon className="revArrow" points={arrow(x[lastIndex]! + (track.net >= 0 ? 0.8 : -0.8), y, track.net >= 0 ? 1 : -1)} />
      </>}
      {track.values.map((_, index) => {
        const dotClass = index === 0 ? "revBaseline" : index === lastIndex ? "revLatest" : "revRing";
        return <circle key={index} className={"revDot " + dotClass} cx={x[index]} cy={y} r={index === lastIndex ? 3.7 : 3} />;
      })}
    </>}
  </svg>;
}

export function DaylightRibbon({ head, activeSlot, destination, disabled, onChoose, pair }: {
  head: Head; activeSlot: number; destination: string; disabled?: boolean; onChoose: (slot: number) => void;
  pair?: { out: number; back: number } | null;
}) {
  const dwell = pair ? dwellGap(pair.out, pair.back, destination) : undefined;
  const x1 = pair ? (Math.min(pair.out, pair.back) + 0.5) * 25 : 0;
  const x2 = pair ? (Math.max(pair.out, pair.back) + 0.5) * 25 : 0;
  const mid = (x1 + x2) / 2;
  const r = 1.6;
  const bracket = `M ${x1} 2 V 10 Q ${x1} 23 ${x1 + r} 23 H ${x2 - r} Q ${x2} 23 ${x2} 10 V 2`;
  return <div className="daylightRibbon" data-pair={dwell ? dwell.tone : undefined}>
    <div className="daylightMeta"><span>Daylight <b>05:30 – 17:30 IST</b></span><small>Tap a slot to change departure</small></div>
    <svg className="sunTransit" viewBox="0 0 400 48" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="passDay" x2="1" y2="0">
          <stop stopColor="#364c79"/><stop offset=".32" stopColor="#b6daf2"/>
          <stop offset=".64" stopColor="#fff2cd"/><stop offset="1" stopColor="#f8ac78"/>
        </linearGradient>
      </defs>
      <rect width="400" height="48" fill="url(#passDay)"/>
      <path d="M0 34 22 16 39 26 60 13 95 40 126 28 158 41 215 36 255 43 293 21 326 37 372 13 400 29V48H0Z" fill="#5f789a" opacity=".5"/>
      <path d="M0 28 42 42 66 30 130 46 181 42 244 48 321 35 360 40 400 24V48H0Z" fill="#284665"/>
      <path d="M0 44 Q200 -28 400 44" fill="none" stroke="#fff" strokeDasharray="4 4" vectorEffect="non-scaling-stroke"/>
      {windows.map((window,i)=>{
        const t=(i+.5)/4;
        const y=44-144*t*(1-t);
        return <g key={window.id} transform={`translate(${400*t} ${y})`}>
          <path d={`M0 0V${48-y}`} stroke="white" opacity={activeSlot===i ? .9 : .24} vectorEffect="non-scaling-stroke"/>
          <circle r={activeSlot===i ? 6 : 2} fill={activeSlot===i ? "#ffb543" : "white"} stroke="white" strokeWidth="1.5"/>
        </g>;
      })}
      {pair && <path d={`M${4*x1} 45H${4*x2}`} stroke="#94efd2" strokeWidth="3"/>}
    </svg>
    <div className="daylightSegments" role="group" aria-label="Daylight crossing slots">
      {windows.map((window, slot) => {
        const leg = head.windows[slot];
        const signal = head.isStale || !leg ? "UNKNOWN" : leg.signal;
        const range = window.time.replace("-", "–");
        const [start, end] = window.time.split(/[-–]/);
        return <button key={window.id} type="button" data-signal={signal} aria-pressed={activeSlot === slot}
          data-outbound={pair?.out === slot || undefined} data-return={pair?.back === slot || undefined}
          disabled={disabled || !leg} aria-label={`${range} IST · ${signal === "UNKNOWN" ? "Stale forecast" : signal}`}
          onClick={() => onChoose(slot)}>
          <span className="daylightTime"><span className="daylightStart">{start}</span>{end && <span className="daylightEnd">–{end}</span>}</span>
          <i className="daylightDot" aria-hidden="true"/>
        </button>;
      })}
    </div>
    <div className="daylightDwell">
      {dwell && pair ? <>
        <svg className="dwellBracket" viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden="true">
          <path d={bracket} vectorEffect="non-scaling-stroke" />
        </svg>
        <span className={"dwellPill " + dwell.tone} style={{ left: mid + "%" }}>{dwell.text}</span>
      </> : null}
    </div>
  </div>;
}

export function CorridorSignalStrip({ reversed, cache, caching, canCache, error, onCache }: {
  reversed: boolean; cache: TunnelCacheState | "checking"; caching: boolean; canCache: boolean; error: string; onCache: () => void;
}) {
  const ready = cache === "ready";
  const checking = cache === "checking";
  return <section className="signalZone" aria-label="Corridor signal zones">
    <svg className="tunnelCutaway" viewBox="0 0 600 76" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="tunnelLight" x2="0" y2="1">
        <stop stopColor="#d8e9f7"/><stop offset="1" stopColor="#fff0ce"/>
      </linearGradient></defs>
      <rect width="600" height="76" fill="url(#tunnelLight)"/>
      <g transform={reversed ? "translate(600) scale(-1 1)" : undefined}>
        <path d="M101 36Q132 16 163 36Z" fill="#ffcd80"/>
        <path fill="#8da5c2" d="M0 23 40 49 114 35 160 48 230 24 264 43 340 8 406 33 452 13 534 43 577 20 600 28V76H0Z"/>
        <path fill="#344f6b" d="M0 45 94 60 166 51 194 40 239 58 302 32 334 21 370 3 421 26 439 20 492 51 548 41 600 48V76H0Z"/>
        <path fill="#fff8e9" d="M302 32 334 21 370 3 421 26 439 20 457 31 439 26 424 34 391 19 395 26 370 10 346 30 354 19Z"/>
        <path fill="#10283f" d="M0 65 200 56 243 60 330 39 390 33 482 53 600 43V76H0Z"/>
        <g fill="none" strokeLinecap="round" vectorEffect="non-scaling-stroke">
          <path d="M0 71 90 67 214 57 276 57M468 57 600 51" stroke="#9fe5cd" strokeWidth="3"/>
          <path d="M276 57H468" stroke="#ffcf8d" strokeWidth="3" strokeDasharray="6 6"/>
          <path d="M272 61V55a5 5 0 0 1 10 0v6M462 61V55a5 5 0 0 1 10 0v6" stroke="#fff" strokeWidth="3"/>
        </g>
      </g>
    </svg>
    <div className="signalZones" aria-label="Typical corridor coverage">
      {(reversed ? [...CORRIDOR_SIGNAL_ZONES].reverse() : CORRIDOR_SIGNAL_ZONES).map((zone, index) => <Fragment key={zone.name}>
        {index > 0 && <span className="signalArrow" aria-hidden="true">→</span>}
        <span data-zone={zone.name} className={"signalZoneItem zone-" + zone.tone}>
          <span className="signalZoneName">{zone.name}{"detail" in zone && <small> ({zone.detail})</small>}</span>
          <span className="signalZoneStatus">
            {zone.tone === "none" ? <WifiOff size={12} aria-hidden="true"/> : zone.tone === "good" ? <RadioTower size={12} aria-hidden="true"/> : <span className="signalBars" aria-hidden="true"><i/><i/><i/></span>}
            {zone.status}
          </span>
        </span>
      </Fragment>)}
    </div>
    <div className="signalZoneFooter">
      <small>Typical corridor coverage · not live tower telemetry</small>
      {ready ? <span className="tunnelStatus" data-state="ready" role="status"><i aria-hidden="true"/>Offline ready · Cached for tunnel</span>
        : checking ? <span className="tunnelChecking" role="status"><LoaderCircle className="spin" size={13} aria-hidden="true"/>Checking offline cache</span>
        : <button type="button" className="tunnelAction" disabled={caching || !canCache} onClick={onCache}>
          {caching ? <LoaderCircle className="spin" size={14} aria-hidden="true"/> : <CloudDownload size={14} aria-hidden="true"/>}
          {caching ? "Caching brief" : "Cache for tunnel"}
        </button>}
    </div>
    {error && <p className="tunnelError" role="status">{error}</p>}
    {!canCache && !ready && !error && <p className="tunnelNote">Audio cache is available for upcoming replay or live windows with a ready brief.</p>}
  </section>;
}

export function ExecutionWaterfall({ execution, replay, live, compact = false }: {
  execution: WaterfallInput | null | undefined; replay: boolean; live?: boolean; compact?: boolean;
}) {
  if (!execution?.steps?.length) return <div className="trace">Waiting for execution</div>;
  const waterfall = executionWaterfall(execution, replay && !live);
  if (waterfall.kind === "retry") {
    return <div className={"retryWaterfall" + (compact ? " compact" : "")} role="group" aria-label="429 retry waterfall">
      <div className="waterfallHead"><span>Retry waterfall</span><span>{waterfall.totalMs.toLocaleString("en-US")} ms</span></div>
      <div className="retryTimeline">
        {waterfall.segments.map(segment => <span key={segment.id} className={"retrySegment state-" + segment.status}
          data-state={segment.status} style={{ flexGrow: segment.durationMs }} title={segment.label + " · " + segment.durationMs + " ms"}>
          <b>{segment.label}</b>
          {!compact && <small>{segment.durationMs} ms</small>}
        </span>)}
      </div>
    </div>;
  }
  const total = Math.max(1, waterfall.totalMs);
  return <div className={"executionWaterfall" + (compact ? " compact" : "")} role="group" aria-label="Execution waterfall">
    <div className="waterfallHead"><span>Execution waterfall</span><span>{waterfall.totalMs.toLocaleString("en-US")} ms</span></div>
    <div className="waterfallRows">
      {waterfall.segments.map(segment => <div key={segment.id} className="wfRow" data-step={segment.label} data-duration={segment.durationMs}
        data-state={segment.status}>
        <span className="wfName">{segment.label}</span>
        <span className="wfTrack">
          <i className="wfBar" data-state={segment.status}
            style={{ left: (segment.startMs / total * 100) + "%", width: (segment.durationMs / total * 100) + "%" }}/>
        </span>
        <span className="wfMs">{segment.durationMs.toLocaleString("en-US")} ms</span>
      </div>)}
    </div>
  </div>;
}

export function PredicateDiffCard({ attempted, current, stamp }: { attempted: string; current: string; stamp?: string }) {
  const from = formatRunIST(attempted);
  const to = formatRunIST(current);
  const outcome = stamp ?? `${from.utc.slice(0, 3)} REJECTED · ${to.utc.slice(0, 3)} HEAD HELD`;
  return <div className="predicateDiff" role="status" aria-label="DynamoDB fence predicate diff">
    <div className="predicateTop">
      <span className="predicateTitle">DynamoDB Fence · Predicate Diff</span>
      <code className="predicateCondition">attribute_not_exists(headRunTime) OR :incomingRun &gt; headRunTime</code>
    </div>
    <div className="predicateRow">
      <span className="predicateSide incoming"><small>Incoming:</small><del>{from.utc} · {from.date}</del></span>
      <span className="predicateVs" aria-hidden="true">→</span>
      <span className="predicateSide head"><small>Head:</small><b>{to.utc} · {to.date}</b></span>
      <strong className="predicateStamp">{outcome}</strong>
    </div>
  </div>;
}

export function ElevationProfile({ roadM, gridM }: { roadM: number; gridM: number }) {
  const summary = elevationSummary(roadM, gridM);
  const scale = Math.max(roadM, gridM, 1);
  const roadPct = Math.max(2, roadM / scale * 100);
  const gridPct = Math.max(2, gridM / scale * 100);
  const road = roadM.toLocaleString("en-US") + " m";
  const grid = gridM.toLocaleString("en-US") + " m";
  return <figure className="elevationProfile" data-delta={summary.deltaM}>
    <div className="elevRows" role="img"
      aria-label={`Road elevation ${road} versus ECMWF 9 km grid cell ${grid}. ${summary.label}.`}>
      <div className="elevationText"><span>Road</span><span>ECMWF · 9 km</span></div>
      <svg width="100%" height="52" viewBox="0 0 100 52" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 13H100 M0 39H100" stroke="#edf1f5" strokeWidth="8"/>
        <rect y="9" width={roadPct} height="8" rx="2" fill="#0b121e"/>
        <rect y="35" width={gridPct} height="8" rx="2" fill="#7395ac"/>
      </svg>
      <div className="elevationText"><b>{road}</b><b>{grid}</b></div>
    </div>
    <figcaption>
      <span className="elevDelta">{summary.label}</span>
      <small>{summary.note}</small>
    </figcaption>
  </figure>;
}
