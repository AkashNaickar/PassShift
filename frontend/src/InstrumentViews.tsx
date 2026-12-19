import { Fragment } from "react";
import { CloudDownload, LoaderCircle, RadioTower, WifiOff } from "lucide-react";
import { windows } from "@passshift/shared/driver";
import type { VehicleProfile } from "@passshift/shared/traveler";
import { formatRunIST } from "@passshift/shared/traveler";
import type { Head } from "./api";
import {
  CORRIDOR_SIGNAL_ZONES, dwellGap, elevationSummary, executionWaterfall, REVISION_TRACK,
  revisionTrack, snowGauge, type WaterfallInput
} from "./instruments";
import type { TunnelCacheState } from "./tunnelCache";

export function ThresholdGauge({ snowCm, vehicle }: { snowCm: number; vehicle: VehicleProfile }) {
  const gauge = snowGauge(snowCm, vehicle);
  const label = `Distance to flip: portal snow ${gauge.value.toFixed(2)} cm. CAUTION at ${gauge.caution.toFixed(2)} cm, HOLD at ${gauge.hold.toFixed(2)} cm. ${gauge.margin}.`;
  return <div className="thresholdGauge" role="img" aria-label={label} data-vehicle={vehicle} data-signal={gauge.signal}>
    <div className="thresholdPlot" aria-hidden="true">
      <div className="thresholdTrack">
        <span className="thresholdFill" style={{ width: gauge.valuePct + "%" }} />
      </div>
      <span className="thresholdLimit thresholdCaution" style={{ left: gauge.cautionPct + "%" }}><i/><b>CAUTION</b></span>
      <span className="thresholdLimit thresholdHold" style={{ left: gauge.holdPct + "%" }}><i/><b>HOLD</b></span>
      <span className="thresholdNeedle" style={{ left: gauge.valuePct + "%" }} />
    </div>
    <span className="thresholdMargin" aria-hidden="true">{gauge.margin}</span>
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

export function CorridorSignalStrip({ cache, caching, canCache, error, onCache }: {
  cache: TunnelCacheState | "checking"; caching: boolean; canCache: boolean; error: string; onCache: () => void;
}) {
  const ready = cache === "ready";
  const checking = cache === "checking";
  return <section className="signalZone" aria-label="Corridor signal zones">
    <div className="signalZones" aria-label="Typical corridor coverage">
      {CORRIDOR_SIGNAL_ZONES.map((zone, index) => <Fragment key={zone.name}>
        {index > 0 && <span className="signalArrow" aria-hidden="true">→</span>}
        <span className={"signalZoneItem zone-" + zone.tone}>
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
      <div className="elevRow">
        <span className="elevRowLabel">Road elevation</span>
        <span className="elevTrack" aria-hidden="true"><i className="elevBar elevRoad" style={{ width: roadPct + "%" }}/></span>
        <b className="elevValue">{road}</b>
      </div>
      <div className="elevRow">
        <span className="elevRowLabel">ECMWF 9 km grid cell</span>
        <span className="elevTrack" aria-hidden="true"><i className="elevBar elevGrid" style={{ width: gridPct + "%" }}/></span>
        <b className="elevValue">{grid}</b>
      </div>
    </div>
    <figcaption>
      <span className="elevDelta">{summary.label}</span>
      <small>{summary.note}</small>
    </figcaption>
  </figure>;
}
