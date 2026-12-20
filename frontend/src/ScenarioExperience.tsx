import { useEffect, useRef, useState } from "react";
import { CarFront, ChevronDown, Snowflake } from "lucide-react";
import {
  CORRIDOR_CHECKPOINTS, STATUS_SEVERITY, VEHICLE_PROFILES, VEHICLE_PROFILE_IDS,
  computeBestCrossingWindow, corridorCheckpoint, evaluateCorridorHour, findHourPoint, formatIstClock,
  getScenarioSummary, hourIso,
  type CheckpointStatus, type CorridorCheckpointId, type HourlyCorridorForecast, type ScenarioId,
  type VehicleClassId
} from "@passshift/shared";
import type { FreezingLevel } from "./instruments";
import { RangeArtwork } from "./Range";

export type ScenarioViewId = "LIVE" | ScenarioId | "LEGACY_PROOF";

export const STATUS_LABEL: Record<CheckpointStatus, string> = {
  GO: "GO", CAUTION: "CAUTION", NO_GO: "NO-GO", CLOSED_LIKELY: "CLOSED"
};

export function humanizeStatusText(text: string) {
  return text
    .replace(/\bCLOSED[_ -]LIKELY\b/g, "CLOSED")
    .replace(/\bNO_GO\b/g, "NO-GO")
    .replace(/\bNO GO\b/g, "NO-GO");
}

export function statusTone(status: CheckpointStatus) {
  return status === "GO" ? "go" : status === "CAUTION" ? "caution" : status === "NO_GO" ? "nogo" : "closed";
}

export function confidenceBand(confidence: number) {
  return confidence >= 0.8 ? "HIGH" : confidence >= 0.55 ? "MODERATE" : "LOW";
}

export const VEHICLE_CLASS_LABELS: Record<VehicleClassId, string> = {
  "2WD_HATCHBACK": "2WD Hatchback",
  "2WD_SUV": "2WD SUV",
  "LOCAL_TAXI_4X4": "Local 4×4",
  "AWD_4X4_CHAINS": "4×4 + Chains"
};

export function vehicleClassLabel(id: VehicleClassId) {
  return VEHICLE_CLASS_LABELS[id] ?? VEHICLE_PROFILES[id].label;
}

const illustratedGarage = typeof location === "undefined" || new URLSearchParams(location.search).get("garage") !== "classic";
const garageModels = {
  "2WD_HATCHBACK": ["Hatchback","2WD","#e87846"],
  "2WD_SUV": ["SUV","2WD","#4d87bd"],
  "LOCAL_TAXI_4X4": ["Local taxi","4×4","#edb439"],
  "AWD_4X4_CHAINS": ["Snow chains","4×4","#398779"]
} as const;

export function SnowCar({id}:{id:VehicleClassId}) {
  const compact = id==="2WD_HATCHBACK";
  const taxi = id==="LOCAL_TAXI_4X4";
  const chains = id==="AWD_4X4_CHAINS";
  return <svg className="snowCar" viewBox="0 0 112 52" aria-hidden="true">
    <path fill="#dceaf4" d="M0 45Q18 39 43 43T112 43V49H0Z"/>
    <path stroke="#8199ae" strokeDasharray="3 3" d="M0 44H33M4 47H30"/>
    <ellipse cx="59" cy="44" rx="44" ry="2" fill="#9bb2c5"/>
    <g className="carBody">
      <path fill={garageModels[id][2]} stroke="#142b42" strokeWidth="2" strokeLinejoin="round"
        d={compact ? "M21 39V25L28 13H56Q61 13 76 26L91 29Q96 30 96 39Z" :
          "M14 38V14Q14 10 19 10H65L79 22 96 25 100 38Z"}/>
      <path fill="#183249" d={compact ? "M26 25 31 16H44V25ZM47 16H56L69 25H47Z" :
        "M18 13H35V22H18ZM38 13H54V22H38ZM57 13H64L74 22H57Z"}/>
      <path stroke="#fffc" strokeWidth="2" d={compact ? "M24 29H76" : "M17 26H81"}/>
      {taxi && <path fill="#fff1bd" stroke="#142b42" strokeWidth="2" d="M39 10V5H54V10Z"/>}
      {chains && <path fill="#254058" d="M20 9V4H62L68 9Z"/>}
      <path stroke="#172a41" strokeWidth="5" strokeLinecap="round" d={compact ? "M21 38H96" : "M14 37H100"}/>
      <path stroke="#fff4bb" strokeWidth="3" d={compact ? "M89 32H94" : "M91 29H97"}/>
      {[compact ? 36 : 30,82].map(x=><g key={x}>
        <circle cx={x} cy="38" r={compact ? 7 : 8} fill="#132539"/>
        <circle cx={x} cy="38" r="3.5" fill="#c2d5e3"/>
        {chains && <circle cx={x} cy="38" r="7" stroke="#ecf4ff" strokeWidth="2" strokeDasharray="2 3" fill="none"/>}
      </g>)}
    </g>
  </svg>;
}

export function VehicleClassSelector({ value, onChange, scenario=false }: {
  scenario?: boolean;
  value: VehicleClassId; onChange: (next: VehicleClassId) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if (!open) return;
    const outside = (event:PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown",outside);
    return ()=>document.removeEventListener("pointerdown",outside);
  },[open]);
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  return <div className="vehicleClassSelector" data-garage={illustratedGarage} ref={root} role="group" aria-label="Vehicle profile"
    onKeyDown={event=>{
      if (event.key==="Escape" && open) {event.stopPropagation(); close();}
    }} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget)) setOpen(false);}}>
    <button ref={trigger} type="button" className="vehicleTrigger" aria-label={vehicleClassLabel(value)} aria-expanded={open}
      aria-controls="vehicle-options" onClick={()=>setOpen(!open)}>
      {illustratedGarage ? <>
        <SnowCar key={value} id={value}/>
        <span className="garageName"><strong>{vehicleClassLabel(value)}</strong></span>
      </> : <><CarFront size={17} aria-hidden="true"/>{vehicleClassLabel(value)}</>}
      <ChevronDown size={15} aria-hidden="true"/>
    </button>
    <div className="vehicleClassButtons" hidden={!open} id="vehicle-options">
      {VEHICLE_PROFILE_IDS.map(id => {
        const profile = VEHICLE_PROFILES[id];
        const detail = scenario ? profile.maxSnowCm+" cm · "+profile.maxWindKmh+" km/h" :
          profile.legacyProfile==="2WD" ? "2WD crossing rules" : "4×4 crossing rules";
        return <button key={id} type="button" data-vehicle-class={id} aria-pressed={value === id}
          title={detail}
          onClick={() => {onChange(id); close();}}>
          {illustratedGarage && <SnowCar id={id}/>}
          <span className="vehicleClassLabel">{vehicleClassLabel(id)}</span>
          <small>{detail}</small>
        </button>;
      })}
    </div>
  </div>;
}

const SCENARIO_POSITIONS: Record<CorridorCheckpointId, [number, number]> = {
  manali: [212, 229],
  solang: [319, 185],
  dhundi: [388, 172],
  south_portal: [429, 164],
  north_portal: [553, 181],
  sissu: [659, 146]
};

function scenarioFreeze(hourRisk: ReturnType<typeof evaluateCorridorHour>): FreezingLevel {
  const points = hourRisk.checkpoints.map(item => ({
    tempC: item.point.tempC,
    elevation: corridorCheckpoint(item.checkpointId).elevationM
  }));
  const minElevation = CORRIDOR_CHECKPOINTS[0]!.elevationM;
  const maxElevation = CORRIDOR_CHECKPOINTS[CORRIDOR_CHECKPOINTS.length - 1]!.elevationM;
  const top = 36, base = 250, viewHeight = 280;
  const pin = (kind: "above" | "below", y: number, label: string): FreezingLevel => ({
    kind, altitudeM: null, y, yPercent: Number((y / viewHeight * 100).toFixed(2)), label
  });
  if (!points.length || points.every(point => point.tempC > 0))
    return pin("above", top, "All checkpoints >0°C");
  if (points.every(point => point.tempC <= 0))
    return pin("below", base, "Sub-zero corridor");
  let altitude = points[0]!.elevation;
  let found = false;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!, b = points[i + 1]!;
    if (a.tempC > 0 && b.tempC <= 0) {
      altitude = a.elevation + (0 - a.tempC) / (b.tempC - a.tempC) * (b.elevation - a.elevation);
      found = true;
      break;
    }
  }
  if (!found) {
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]!, b = points[i + 1]!;
      if ((a.tempC > 0) !== (b.tempC > 0)) {
        altitude = a.elevation + (0 - a.tempC) / (b.tempC - a.tempC) * (b.elevation - a.elevation);
        break;
      }
    }
  }
  const altitudeM = Math.round(altitude / 10) * 10;
  const y = Math.min(base, Math.max(top, 252 - (altitudeM - minElevation) / (maxElevation - minElevation) * 166));
  return {
    kind: "level", altitudeM, y: Number(y.toFixed(1)), yPercent: Number((y / viewHeight * 100).toFixed(2)),
    label: `0°C air · ~${altitudeM.toLocaleString("en-US")} m`
  };
}

export function ScenarioHero({ forecast, vehicleClass, hourOffset, selectedCheckpoint,
  setSelectedCheckpoint, onNavigate, reversed = false }: {
  forecast: HourlyCorridorForecast;
  vehicleClass: VehicleClassId;
  hourOffset: number;
  selectedCheckpoint: CorridorCheckpointId;
  setSelectedCheckpoint: (next: CorridorCheckpointId) => void;
  onNavigate: (target: "simulator" | "map" | "lens") => void;
  reversed?: boolean;
}) {
  const [showClearance, setShowClearance] = useState(true);
  const summary = getScenarioSummary(forecast.id as ScenarioId);
  const hourRisk = evaluateCorridorHour(forecast, hourOffset, vehicleClass);
  const best = computeBestCrossingWindow(forecast, vehicleClass);
  const profile = VEHICLE_PROFILES[vehicleClass];
  const worst = hourRisk.checkpoints.find(item => item.checkpointId === hourRisk.worstCheckpoint)!;
  const selectedItem = hourRisk.checkpoints.find(item => item.checkpointId === selectedCheckpoint) ?? worst;
  const selectedPoint = corridorCheckpoint(selectedItem.checkpointId);
  const clock = formatIstClock(hourIso(forecast.baseTimeIso, hourOffset));
  const freeze = scenarioFreeze(hourRisk);
  const snow = Math.max(...hourRisk.checkpoints.map(item => item.point.snowCmPerHr));
  const startCheckpoint: CorridorCheckpointId = reversed ? "sissu" : "manali";
  const directionLabel = reversed ? "Sissu → Manali" : "Manali → Sissu";
  const directionKey = reversed ? "SISSU_TO_MANALI" : "MANALI_TO_SISSU";
  const startPoint = corridorCheckpoint(startCheckpoint);
  const vehicleText = vehicleClassLabel(vehicleClass);

  return <section className={"scenarioHero panel crossingBoard status-" + statusTone(hourRisk.worstStatus)}
    id="scenario-hero" data-slot={Math.min(3, Math.max(0, Math.floor((parseInt(clock, 10) - 5) / 3)))} data-scenario-id={forecast.id} data-verdict={hourRisk.worstStatus}
    data-vehicle-class={vehicleClass} data-black-ice={hourRisk.blackIceRisk} data-direction={directionKey}
    aria-label={`${summary.label} scenario overview`}>
    <div className="heroScene">
      <div className="range scenarioRange" data-snow={snow >= 1.5 ? "heavy" : snow > 0 ? "light" : "none"}
        data-scenario-range={forecast.id} data-direction={directionKey} role="group"
        aria-label={`Scenario corridor checkpoints. Direction ${directionLabel}, departure at ${startPoint.shortName}.`}>
        <RangeArtwork freeze={freeze}/>
        <div className="sceneTint" aria-hidden="true"/>
        <div className="routePins" data-spotlight="false">
          {hourRisk.checkpoints.map(item => {
            const point = corridorCheckpoint(item.checkpointId);
            const [x, y] = SCENARIO_POSITIONS[item.checkpointId];
            const start = item.checkpointId === startCheckpoint;
            const selected = selectedCheckpoint === item.checkpointId;
            return <button key={item.checkpointId} type="button"
              className={"pin scenarioPin scenarioMarker" + (selected ? " selected" : "")}
              data-checkpoint={item.checkpointId} data-status={item.risk.status}
              data-departure={start ? "true" : undefined}
              aria-pressed={selected} aria-current={start ? "location" : undefined}
              style={{left:x/710*100+"%",top:y/280*100+"%"}}
              title={`${point.shortName} · ${STATUS_LABEL[item.risk.status]}`}
              aria-label={`${point.shortName}: ${STATUS_LABEL[item.risk.status]}${start ? ` · departure (${directionLabel})` : ""}`}
              onClick={() => setSelectedCheckpoint(item.checkpointId)}>
              <span>{point.shortName}</span>
            </button>;
          })}
        </div>
      </div>
      <div className="story scenarioStory">
        <div className="scenarioMeta eyebrow">
          <span className="scenarioMetaName">Simulation · {summary.label}</span>
          <span className="scenarioHourStamp">{clock} IST · +{hourOffset}h</span>
        </div>
        <div className="historyReading">
          <div className="scenarioSignal signal" data-status={hourRisk.worstStatus}>
            <strong>{STATUS_LABEL[hourRisk.worstStatus]}</strong>
            <span>At {corridorCheckpoint(hourRisk.worstCheckpoint).shortName}</span>
          </div>
          <p>{summary.description}</p>
        </div>
        <div className="scenarioHeroActions">
          <button type="button" className="scenarioAction primary" onClick={() => onNavigate("simulator")}>Plan round trip</button>
          <button type="button" className="scenarioAction ghost" aria-pressed={showClearance}
            onClick={() => setShowClearance(!showClearance)}>
            {showClearance ? "Hide details" : "Show details"}
          </button>
        </div>
      </div>
    </div>
    <div className="scenarioReport">
        <div className={"bestWindowCard" + (best.hasPlanableWindow ? "" : " unavailable")} data-status={best.status}
          data-has-window={best.hasPlanableWindow}>
          <small>Best window in forecast · {vehicleText}</small>
          <b>{humanizeStatusText(best.headline)}</b>
          <p>{humanizeStatusText(best.reason)}</p>
          <details className="cardDetails">
            <summary>Confidence details</summary>
            <div className="bestWindowMeta">
              <span>Agreement <b>{best.providerAgreement}</b></span>
              <span>Confidence band <b>{confidenceBand(best.confidence)}</b></span>
              <span data-confidence={best.confidence}>Score <b>{best.confidence.toFixed(2)}</b></span>
            </div>
          </details>
        </div>
        {showClearance && <div className="clearanceCard" data-checkpoint={selectedItem.checkpointId}>
          <div className="clearanceHead">
            <span><Snowflake size={15} aria-hidden="true"/>Vehicle clearance</span>
            <strong>{selectedPoint.shortName} · {vehicleText}</strong>
          </div>
          <p>{selectedItem.risk.humanEquivalent}</p>
          <details className="cardDetails">
            <summary>Clearance details</summary>
            <div className="clearanceMeta">
              <span>Limit <b>{profile.maxSnowCm} cm snow</b> / <b>{profile.maxWindKmh} km/h wind</b></span>
              <span>Black ice <b data-ice={selectedItem.risk.blackIceRisk}>{selectedItem.risk.blackIceRisk}</b></span>
              <span>Providers <b>{selectedItem.risk.providerSpreadScore}</b></span>
              <span>Clearance note: {profile.clearanceLabel}</span>
            </div>
          </details>
        </div>}
    </div>
  </section>;
}

function TrendChart({ forecast, checkpointId, hourOffset }: {
  forecast: HourlyCorridorForecast; checkpointId: CorridorCheckpointId; hourOffset: number;
}) {
  const points = forecast.hours
    .filter(point => point.checkpointId === checkpointId && point.hourOffset >= -48 && point.hourOffset <= 35)
    .sort((a, b) => a.hourOffset - b.hourOffset);
  const width = 900, height = 300;
  const left = 56, right = 20, tempTop = 26, tempHeight = 128, snowTop = 198, snowHeight = 62;
  const plotWidth = width - left - right;
  const x = (offset: number) => left + (offset + 48) / 83 * plotWidth;
  const temps = points.map(point => point.tempC);
  const tempMin = Math.min(-8, Math.floor(Math.min(...temps) - 2));
  const tempMax = Math.max(8, Math.ceil(Math.max(...temps) + 2));
  const tempY = (temp: number) => tempTop + (tempMax - temp) / (tempMax - tempMin) * tempHeight;
  const maxSnow = Math.max(2, ...points.map(point => point.snowCmPerHr));
  const snowBaselineY = snowTop + snowHeight;
  const snowY = (snow: number) => snowBaselineY - snow / maxSnow * snowHeight;
  const tempPath = points.map((point, index) =>
    `${index === 0 ? "M" : "L"}${x(point.hourOffset).toFixed(1)} ${tempY(point.tempC).toFixed(1)}`).join(" ");
  const barWidth = Math.max(3, plotWidth / 84 * 0.58);
  const current = findHourPoint(forecast, checkpointId, hourOffset);
  const currentX = x(current.hourOffset);
  const zeroY = tempY(0);
  const lookbackMax = Math.max(...points.filter(point => point.hourOffset <= 0).map(point => point.snowCmPerHr));
  const futureMax = Math.max(...points.filter(point => point.hourOffset >= 0).map(point => point.snowCmPerHr));
  const crossedZero = points.some(point => point.tempC > 0) && points.some(point => point.tempC <= 0);
  const trend = futureMax > lookbackMax + 0.05 ? "Snow building in the next 36h"
    : lookbackMax > futureMax + 0.05 ? "Snow easing after the 48h lookback"
      : "Snow signal steady across the window";
  return <div className="trendWrap">
    <div className="trendHead">
      <div>
        <b>{corridorCheckpoint(checkpointId).shortName} · 48h lookback + 36h forward</b>
        <span>{trend}{crossedZero ? " · temperatures cross 0°C (melt/refreeze window)" : ""}</span>
      </div>
      <div className="trendNow" data-trend-hour={hourOffset}>
        <span>Snow <b>{current.snowCmPerHr.toFixed(2)} cm/hr</b></span>
        <span>Temp <b>{current.tempC.toFixed(1).replace("-", "−")}°C</b></span>
        <span>Wind <b>{current.windKmh.toFixed(0)} km/h</b></span>
        <span>Vis <b>{Math.round(current.visibilityM).toLocaleString("en-US")} m</b></span>
      </div>
    </div>
    <div className="trendScroll">
      <svg className="trendChart" viewBox={`0 0 ${width} ${height}`} role="img"
        aria-label={`48-hour lookback and 36-hour forward chart for ${corridorCheckpoint(checkpointId).shortName}. ${trend}.`}>
        <rect x={x(-48)} y={tempTop - 8} width={x(0) - x(-48)} height={height - tempTop - 8} fill="#F8FAFC" />
        <rect x={x(0)} y={tempTop - 8} width={x(35) - x(0)} height={height - tempTop - 8} fill="#FFFFFF" />
        <text x={x(-47)} y={tempTop + 8} className="chartAxisLabel">48H LOOKBACK</text>
        <text x={x(1)} y={tempTop + 8} className="chartAxisLabel">36H FORWARD</text>
        <line x1={x(0)} x2={x(0)} y1={tempTop - 8} y2={snowBaselineY + 10} stroke="#CBD5E1" strokeWidth="1" strokeDasharray="3 4" />
        <line x1={left} x2={width - right} y1={zeroY} y2={zeroY} stroke="#DC2626" strokeWidth="1.2" strokeDasharray="5 4" />
        <text x={left - 8} y={zeroY + 3} textAnchor="end" className="chartZeroLabel">0°C</text>
        <text x={left - 8} y={tempY(tempMax) + 4} textAnchor="end" className="chartAxisLabel">{tempMax}°</text>
        <text x={left - 8} y={tempY(tempMin) + 4} textAnchor="end" className="chartAxisLabel">{tempMin}°</text>
        <path d={tempPath} fill="none" stroke="#0F172A" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
        <line x1={left} x2={width - right} y1={snowBaselineY} y2={snowBaselineY} stroke="#CBD5E1" strokeWidth="1" />
        {points.map(point => {
          const barTop = snowY(point.snowCmPerHr);
          return <rect key={"snow" + point.hourOffset} className="snowBar"
            x={x(point.hourOffset) - barWidth / 2} y={barTop}
            width={barWidth} height={Math.max(0, snowBaselineY - barTop)} rx="1.5" />;
        })}
        <text x={left - 8} y={snowTop + 10} textAnchor="end" className="chartAxisLabel">{maxSnow.toFixed(1)}</text>
        <text x={left - 8} y={snowBaselineY - 1} textAnchor="end" className="chartAxisLabel">CM/HR</text>
        <text x={left} y={height - 8} className="chartAxisLabel">−48H</text>
        <text x={x(0)} y={height - 8} textAnchor="middle" className="chartAxisLabel">NOW</text>
        <text x={x(35)} y={height - 8} textAnchor="end" className="chartAxisLabel">+35H</text>
        <line x1={currentX} x2={currentX} y1={tempTop - 8} y2={snowBaselineY + 8} stroke="#0F172A" strokeOpacity=".35" strokeWidth="1" />
        <circle cx={currentX} cy={tempY(current.tempC)} r="4.2" fill="#fff" stroke="#0F172A" strokeWidth="2.2" />
      </svg>
    </div>
  </div>;
}

export function ScenarioOverview({ forecast, vehicleClass, hourOffset, setHourOffset,
  selectedCheckpoint, setSelectedCheckpoint, reversed = false }: {
  forecast: HourlyCorridorForecast;
  vehicleClass: VehicleClassId;
  hourOffset: number;
  setHourOffset: (next: number) => void;
  selectedCheckpoint: CorridorCheckpointId;
  setSelectedCheckpoint: (next: CorridorCheckpointId) => void;
  reversed?: boolean;
}) {
  const summary = getScenarioSummary(forecast.id as ScenarioId);
  const risk = evaluateCorridorHour(forecast, hourOffset, vehicleClass);
  const hourLabel = formatIstClock(hourIso(forecast.baseTimeIso, hourOffset));
  const orderedCheckpoints = reversed ? [...risk.checkpoints].reverse() : risk.checkpoints;
  const trendCheckpoints = reversed ? [...CORRIDOR_CHECKPOINTS].reverse() : CORRIDOR_CHECKPOINTS;
  const vehicleText = vehicleClassLabel(vehicleClass);
  return <div className="scenarioOverview">
    <section className="panel scenarioHourPanel" aria-label="Scenario forecast risk table">
      <div className="scenarioHourHead">
        <div>
          <h2>Checkpoint forecast</h2>
          <p>{summary.label} · {vehicleText}</p>
        </div>
        <div className="scenarioHourReadout" data-scrub-hour={hourOffset}>
          <b>+{hourOffset}h</b><span>{hourLabel} IST</span>
        </div>
      </div>
      <label className="scenarioHourSlider">
        <span>Forecast hour</span>
        <input type="range" min={0} max={35} step={1} value={hourOffset}
          aria-label="Forecast hour" onChange={event => setHourOffset(Number(event.target.value))} />
        <small>+0h 05:30 IST → +35h 16:30 IST next day</small>
      </label>
      <div className="riskTableWrap">
        <table className="riskTable">
          <caption>Six corridor checkpoints at +{hourOffset}h ({hourLabel} IST) for {vehicleText}</caption>
          <colgroup>
            <col/><col/><col/><col/><col/><col/>
          </colgroup>
          <thead>
            <tr>
              <th scope="col">Checkpoint</th>
              <th scope="col">Risk</th>
              <th scope="col">Snow <span>cm/h</span></th>
              <th scope="col">Temp <span>°C</span></th>
              <th scope="col">Wind <span>km/h</span></th>
              <th scope="col">Vis <span>m</span></th>
            </tr>
          </thead>
          <tbody>
            {orderedCheckpoints.map(item => {
              const checkpoint = corridorCheckpoint(item.checkpointId);
              const selected = selectedCheckpoint === item.checkpointId;
              return <tr key={item.checkpointId} className="riskRow" data-checkpoint={item.checkpointId}
                data-status={item.risk.status} data-selected={selected}
                onClick={() => setSelectedCheckpoint(item.checkpointId)}>
                <th scope="row">
                  <button type="button" className="riskCheckpoint" aria-pressed={selected}
                    onClick={event => { event.stopPropagation(); setSelectedCheckpoint(item.checkpointId); }}>
                    {checkpoint.shortName}
                  </button>
                </th>
                <td><span className="riskStatus"><i aria-hidden="true"/>{STATUS_LABEL[item.risk.status]}</span></td>
                <td>{item.point.snowCmPerHr.toFixed(2)}</td>
                <td>{item.point.tempC.toFixed(1).replace("-", "−")}</td>
                <td>{item.point.windKmh.toFixed(0)}</td>
                <td>{Math.round(item.point.visibilityM).toLocaleString("en-US")}</td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
    </section>
    <section className="panel trendPanel" aria-label="Historical 48-hour trend and 36-hour forward chart">
      <div className="trendCheckpoints" role="group" aria-label="Trend checkpoint">
        {trendCheckpoints.map(checkpoint => <button key={checkpoint.id} type="button"
          aria-pressed={selectedCheckpoint === checkpoint.id}
          onClick={() => setSelectedCheckpoint(checkpoint.id)}>{checkpoint.shortName}</button>)}
      </div>
      <TrendChart forecast={forecast} checkpointId={selectedCheckpoint} hourOffset={hourOffset} />
      <p className="sectionCaption">Simulated scenario · snowfall in cm/hr with the 0°C freezing line from the same hourly forecast.</p>
    </section>
  </div>;
}

export function riskAgreement(states: CheckpointStatus[]) {
  return states.reduce((worst, status) => STATUS_SEVERITY[status] > STATUS_SEVERITY[worst] ? status : worst, "GO" as CheckpointStatus);
}
