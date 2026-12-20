import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Copy, Fuel, MapPin, Phone, Send, ShieldAlert, Siren, X } from "lucide-react";
import {
  CORRIDOR_CHECKPOINTS, CORRIDOR_SEGMENTS, EMERGENCY_CONTACTS, FUEL_WARNINGS, HAZARD_TYPES,
  HAZARD_TYPE_LABELS, STATUS_SEVERITY, corridorCheckpoint, evaluateCheckpointRisk,
  findHourPoint, formatIstClock, hourIso,
  type CheckpointStatus, type CorridorCheckpointId, type HazardReport, type HazardType,
  type HourlyCorridorForecast, type VehicleClassId
} from "@passshift/shared";
import { STATUS_LABEL, vehicleClassLabel } from "./ScenarioExperience";
import { fetchHazardReports, groupHazardReports, submitHazardReport, subscribeHazardReports, type HazardFeedSource } from "./hazardsClient";
import "./corridor-geometry.css";

const ELEVATION_MIN_M = 2000;
const ELEVATION_MAX_M = 3180;
const ELEVATION_MAX_KM = 40;
const ELEVATION_GRID_M = [2200, 2600, 3000] as const;
const ELEVATION_FALLBACK_SIZE = { width: 780, height: 220 } as const;

const MAP_WIDTH = 780, MAP_HEIGHT = 340;
const MAP_POINTS: Record<CorridorCheckpointId, [number, number]> = {
  manali: [86, 252], solang: [206, 208], dhundi: [330, 176],
  south_portal: [446, 156], north_portal: [570, 128], sissu: [700, 90]
};

function curvePath(from: CorridorCheckpointId, to: CorridorCheckpointId) {
  const [x1, y1] = MAP_POINTS[from];
  const [x2, y2] = MAP_POINTS[to];
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2 - 12;
  return `M${x1} ${y1} Q${mx} ${my} ${x2} ${y2}`;
}

function segmentStatus(from: CorridorCheckpointId, to: CorridorCheckpointId,
  statuses: Map<CorridorCheckpointId, CheckpointStatus>) {
  const a = statuses.get(from) ?? "GO";
  const b = statuses.get(to) ?? "GO";
  return STATUS_SEVERITY[a] >= STATUS_SEVERITY[b] ? a : b;
}

function availableCheckpoints(forecast: HourlyCorridorForecast) {
  return CORRIDOR_CHECKPOINTS.filter(checkpoint =>
    forecast.hours.some(point => point.checkpointId === checkpoint.id));
}

function freezingAtHour(forecast: HourlyCorridorForecast, hourOffset: number,
  checkpoints: readonly (typeof CORRIDOR_CHECKPOINTS)[number][]) {
  const points = checkpoints.map(checkpoint => ({
    elevationM: checkpoint.elevationM,
    tempC: findHourPoint(forecast, checkpoint.id, hourOffset).tempC
  }));
  if (points.every(point => point.tempC > 0)) {
    return { kind: "above" as const, altitudeM: null, label: "0°C above 3,120 m" };
  }
  if (points.length && points.every(point => point.tempC <= 0)) {
    return { kind: "below" as const, altitudeM: null, label: "0°C below 2,050 m" };
  }
  let altitude = points[0]?.elevationM ?? 2050;
  for (let index = 0; index < points.length - 1; index++) {
    const a = points[index]!, b = points[index + 1]!;
    if ((a.tempC > 0) !== (b.tempC > 0)) {
      altitude = a.elevationM + (0 - a.tempC) / (b.tempC - a.tempC) * (b.elevationM - a.elevationM);
      break;
    }
  }
  const altitudeM = Math.round(altitude / 10) * 10;
  return { kind: "level" as const, altitudeM, label: `0°C air · ~${altitudeM.toLocaleString("en-US")} m` };
}

function useViewportSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      const width = Math.round(rect.width * 100) / 100;
      const height = Math.round(rect.height * 100) / 100;
      setSize(current => current.width === width && current.height === height ? current : { width, height });
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  return [ref, size] as const;
}

function buildElevationGeometry(width: number, height: number) {
  const compact = width < 520;
  const plotLeft = compact ? 42 : 50;
  const rightAxis = compact ? 58 : 76;
  const plotRight = Math.max(plotLeft + 80, width - rightAxis);
  const plotTop = compact ? 14 : 18;
  const labelArea = compact ? 46 : 36;
  const plotBottom = Math.max(plotTop + 72, height - labelArea);
  const kmToX = (km: number) => plotLeft + (km / ELEVATION_MAX_KM) * (plotRight - plotLeft);
  const elevationToY = (elevationM: number) =>
    plotTop + ((ELEVATION_MAX_M - elevationM) / (ELEVATION_MAX_M - ELEVATION_MIN_M)) * (plotBottom - plotTop);
  const points = CORRIDOR_CHECKPOINTS.map(checkpoint => ({
    checkpoint,
    x: kmToX(checkpoint.km),
    y: elevationToY(checkpoint.elevationM)
  }));
  const freezeBadgeX = plotRight + 5;
  return {
    width, height, compact, plotLeft, plotRight, plotTop, plotBottom,
    elevationToY, points, freezeBadgeX,
    freezeBadgeWidth: Math.max(34, width - freezeBadgeX - 4),
    labelFontSize: compact ? 10 : 9.5,
    axisFontSize: 8.5,
    labelLineHeight: compact ? 12 : 11.5,
    labelRowStagger: compact ? 12 : 0,
    labelFirstBaseline: plotBottom + 14
  };
}

async function copyToClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch { return false; }
  }
}

function formatCoordinates(lat: number, lon: number) {
  const ns = lat >= 0 ? "N" : "S";
  const ew = lon >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(4)}° ${ns}, ${Math.abs(lon).toFixed(4)}° ${ew}`;
}

function sourceLabel(source: HazardReport["source"]) {
  return source === "DYNAMODB" ? "DynamoDB · 6h TTL"
    : source === "LOCAL_FIXTURE" ? "Local fixture · 6h TTL"
    : "Local only · not synced";
}

function hazardFeedHeadline(loading: boolean, offline: boolean, source: HazardFeedSource | undefined) {
  if (loading) return "Loading recent reports…";
  if (offline || source === "LOCAL_REPLAY_FALLBACK") return "Local replay fallback · reports stay on this device and expire after 6h.";
  if (source === "LOCAL_FIXTURE") return "Local fixture preview · in-memory reports expire after 6h · not synced to DynamoDB.";
  if (source === "DYNAMODB") return "Synced from DynamoDB · reports expire after 6h via TTL.";
  return "Report source unavailable · reports expire after 6h.";
}

export function CorridorMap({ forecast, vehicleClass, hourOffset, selectedCheckpoint, setSelectedCheckpoint }: {
  forecast: HourlyCorridorForecast;
  vehicleClass: VehicleClassId;
  hourOffset: number;
  selectedCheckpoint: CorridorCheckpointId;
  setSelectedCheckpoint: (next: CorridorCheckpointId) => void;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [reports, setReports] = useState<HazardReport[]>([]);
  const [hazardOffline, setHazardOffline] = useState(false);
  const [hazardLoading, setHazardLoading] = useState(true);
  const [hazardSource, setHazardSource] = useState<HazardFeedSource | undefined>(undefined);
  const [hazardType, setHazardType] = useState<HazardType>("BLACK_ICE");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitStatus, setSubmitStatus] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [elevationCanvasRef, elevationSize] = useViewportSize<HTMLDivElement>();
  const forecastLabel = forecast.label;
  const simulated = forecast.simulated === true;
  const visibilityAvailable = (forecast as { visibilityAvailable?: boolean }).visibilityAvailable !== false;
  const checkpoints = availableCheckpoints(forecast);
  const riskCheckpoints = checkpoints.map(checkpoint => {
    const point = findHourPoint(forecast, checkpoint.id, hourOffset);
    return { checkpointId: checkpoint.id, point, risk: evaluateCheckpointRisk(point, vehicleClass) };
  });
  const worstStatus = riskCheckpoints.reduce<CheckpointStatus>((worst, item) =>
    STATUS_SEVERITY[item.risk.status] > STATUS_SEVERITY[worst] ? item.risk.status : worst, "GO");
  const risk = { checkpoints: riskCheckpoints, worstStatus };
  const statusById = new Map(riskCheckpoints.map(item => [item.checkpointId, item.risk.status] as const));
  const availableIds = new Set(checkpoints.map(checkpoint => checkpoint.id));
  const activeCheckpointId = riskCheckpoints.some(item => item.checkpointId === selectedCheckpoint)
    ? selectedCheckpoint
    : riskCheckpoints[0]?.checkpointId ?? selectedCheckpoint;
  const selectedRisk = riskCheckpoints.find(item => item.checkpointId === activeCheckpointId) ?? riskCheckpoints[0]!;
  const checkpoint = corridorCheckpoint(activeCheckpointId);
  const vehicleText = vehicleClassLabel(vehicleClass);
  const selectedPoint = selectedRisk.point;
  const freeze = freezingAtHour(forecast, hourOffset, checkpoints);
  const clock = formatIstClock(hourIso(forecast.baseTimeIso, hourOffset));
  const elevationWidth = elevationSize.width > 0 ? elevationSize.width : ELEVATION_FALLBACK_SIZE.width;
  const elevationHeight = elevationSize.height > 0 ? elevationSize.height : ELEVATION_FALLBACK_SIZE.height;
  const elevation = buildElevationGeometry(elevationWidth, elevationHeight);
  const feedSource = hazardSource ?? reports[0]?.source;

  useEffect(() => {
    let alive = true;
    void fetchHazardReports().then(result => {
      if (!alive) return;
      setReports(result.reports);
      setHazardOffline(result.offline);
      setHazardSource(result.source);
      setHazardLoading(false);
    });
    const unsubscribe = subscribeHazardReports(report => {
      setReports(current => [report, ...current.filter(item => item.id !== report.id)].slice(0, 25));
      setHazardOffline(report.source !== "DYNAMODB" && report.source !== "LOCAL_FIXTURE");
      setHazardSource(report.source);
    });
    return () => { alive = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (sheetOpen && !dialog.open) dialog.showModal();
    else if (!sheetOpen && dialog.open) dialog.close();
  }, [sheetOpen]);

  useEffect(() => {
    setCopyStatus("");
    setSubmitStatus("");
    setSubmitError("");
  }, [selectedCheckpoint]);

  function openSheet(id: CorridorCheckpointId) {
    setSelectedCheckpoint(id);
    setSheetOpen(true);
  }

  async function copyText(text: string, label: string) {
    const ok = await copyToClipboard(text);
    setCopyStatus(ok ? `${label} copied to clipboard.` : `Clipboard unavailable — select the ${label.toLowerCase()} manually.`);
  }

  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setSubmitStatus("");
    setSubmitError("");
    const input = { checkpointId: activeCheckpointId, hazardType, ...(note.trim() ? { note: note.trim() } : {}) };
    try {
      const { report, offline, source } = await submitHazardReport(input);
      setReports(current => [report, ...current.filter(item => item.id !== report.id)]);
      setHazardOffline(offline);
      setHazardSource(source);
      setNote("");
      setSubmitStatus(offline
        ? "Hazard saved on this device only (not synced). It expires in 6h."
        : `Hazard report saved with 6h TTL (${HAZARD_TYPE_LABELS[report.hazardType]} at ${checkpoint.shortName}).`);
    } catch (error) {
      setSubmitError(error instanceof Error && error.message
        ? error.message
        : "Hazard report could not be submitted. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const sosText = [
    "SOS · PassShift field report",
    `Checkpoint: ${checkpoint.name}`,
    `GPS: ${formatCoordinates(checkpoint.latitude, checkpoint.longitude)}`,
    `Elevation: ${checkpoint.elevationM} m · km ${checkpoint.km}`,
    `Forecast: ${forecastLabel} (+${hourOffset}h · ${clock} IST)${simulated ? " · simulated replay" : ""}`,
    `Risk at ${checkpoint.shortName}: ${STATUS_LABEL[selectedRisk.risk.status]} · ${selectedRisk.risk.humanEquivalent}`,
    `Weather: ${selectedPoint.snowCmPerHr.toFixed(1)} cm/hr snow · ${selectedPoint.tempC.toFixed(1)}°C · wind ${selectedPoint.windKmh.toFixed(0)} km/h · vis ${visibilityAvailable ? Math.round(selectedPoint.visibilityM) + " m" : "not reported"}`,
    `Vehicle: ${vehicleText}`,
    "Nearest Lahaul-side fuel: Tandi (~35 km past North Portal).",
    "Emergency: 112 · Police 100 · Ambulance 108 · Himachal DEOC 1077"
  ].join("\n");

  const profilePath = elevation.points.map(({ x, y }, index) =>
    `${index === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`).join(" ");
  const firstProfilePoint = elevation.points[0]!;
  const lastProfilePoint = elevation.points[elevation.points.length - 1]!;
  const profileAreaPath = `${profilePath} L${lastProfilePoint.x.toFixed(2)} ${elevation.plotBottom.toFixed(2)} L${firstProfilePoint.x.toFixed(2)} ${elevation.plotBottom.toFixed(2)} Z`;
  const southPortalPoint = elevation.points.find(item => item.checkpoint.id === "south_portal")!;
  const northPortalPoint = elevation.points.find(item => item.checkpoint.id === "north_portal")!;
  const tunnelProfilePath = `M${southPortalPoint.x.toFixed(2)} ${southPortalPoint.y.toFixed(2)} L${northPortalPoint.x.toFixed(2)} ${northPortalPoint.y.toFixed(2)}`;
  const freezeY = freeze.altitudeM === null ? null : elevation.elevationToY(freeze.altitudeM);
  const freezeLineY = freeze.kind === "above" ? elevation.plotTop + 4
    : freeze.kind === "below" ? elevation.plotBottom - 4
    : Math.max(elevation.plotTop, Math.min(elevation.plotBottom, freezeY ?? elevation.plotTop));
  const freezeLabel = freeze.kind === "level" ? `0°C air · ~${freeze.altitudeM!.toLocaleString("en-US")} m`
    : freeze.kind === "above" ? "0°C above 3,120 m" : "0°C below 2,050 m";
  const maxCheckpointElevation = Math.max(...CORRIDOR_CHECKPOINTS.map(point => point.elevationM)).toLocaleString("en-US");
  const minCheckpointElevation = Math.min(...CORRIDOR_CHECKPOINTS.map(point => point.elevationM)).toLocaleString("en-US");
  const freezeBadgeLines = freeze.kind === "level"
    ? ["0°C", `~${Math.round(freeze.altitudeM ?? 0).toLocaleString("en-US")} m`]
    : freeze.kind === "above" ? ["0°C", "above", `${maxCheckpointElevation} m`]
    : ["0°C", "below", `${minCheckpointElevation} m`];
  const freezeBadgeHeight = 17 + (freezeBadgeLines.length - 1) * 10;
  const freezeBadgeTop = Math.max(elevation.plotTop + 2,
    Math.min(elevation.plotBottom - freezeBadgeHeight - 2, freezeLineY - freezeBadgeHeight / 2));

  return <section className="panel corridorMapPanel" aria-label="Corridor map and elevation profile">
    <div className="mapHead">
      <div>
        <h2>Corridor Map · Manali → Sissu</h2>
        <p>{forecastLabel} · +{hourOffset}h ({clock} IST) · {vehicleText} · Tap a checkpoint for the emergency sheet.</p>
      </div>
      <button type="button" className="mapEmergencyBtn" onClick={() => openSheet(activeCheckpointId)}>
        <Siren size={16} aria-hidden="true"/>Emergency &amp; report
      </button>
    </div>

    <div className="corridorMapCanvas" data-map-status={risk.worstStatus}>
      <svg className="corridorMapSvg" viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`} preserveAspectRatio="none" role="img"
        aria-label={`Schematic alpine corridor map from Manali to Sissu with six checkpoints and the 9.02 km Atal Tunnel`}>
        <defs>
          <linearGradient id="mapBg" x2="0" y2="1">
            <stop stopColor="#0F172A" /><stop offset=".58" stopColor="#1E293B" /><stop offset="1" stopColor="#334155" />
          </linearGradient>
        </defs>
        <rect width={MAP_WIDTH} height={MAP_HEIGHT} fill="url(#mapBg)" />
        <g fill="none" stroke="rgba(148,163,184,.16)" strokeWidth="1">
          <path d="M-20 300C90 220 170 296 270 232S470 250 560 160 720 132 820 54" />
          <path d="M-20 252C80 186 162 250 262 192S448 214 552 124 712 98 808 20" />
          <path d="M-20 344C110 264 188 334 292 270S488 288 584 196 748 168 840 96" />
          <path d="M70 20C150 86 230 30 320 90S500 70 600 130 720 126 780 190" />
          <path d="M-20 196C96 140 170 204 262 148S436 170 540 84 704 62 820 -18" />
        </g>
        <path fill="#020617" opacity=".38" d="M0 286 98 246 188 274 286 216 372 250 466 192 560 228 656 154 760 194 780 176V340H0Z" />
        <path fill="#334155" opacity=".34" d="M0 312 96 280 190 300 292 252 392 284 482 232 580 262 684 196 780 224V340H0Z" />
        <path fill="none" stroke="#64748B" strokeOpacity=".34" strokeWidth="2" d="M40 322C150 292 236 318 320 290S498 302 610 254 736 230 780 198" />
        <text x="18" y="26" fill="#E2E8F0" fontSize="11" fontWeight="700" letterSpacing=".08em">ALPINE CORRIDOR · SCHEMATIC</text>
        <text x="18" y="41" fill="#94A3B8" fontSize="9">Not a navigation map · 2,050 m → 3,120 m</text>
        {CORRIDOR_SEGMENTS.map(segment => {
          const from = segment.from as CorridorCheckpointId;
          const to = segment.to as CorridorCheckpointId;
          const status = segmentStatus(from, to, statusById);
          return <g key={segment.id}>
            <path d={curvePath(from, to)} fill="none" stroke="rgba(5,16,28,.8)" strokeWidth={segment.tunnel ? 13 : 12} strokeLinecap="round" />
            <path className="mapSegment" data-segment={segment.id} data-status={status} data-tunnel={segment.tunnel}
              d={curvePath(from, to)} fill="none" strokeWidth={segment.tunnel ? 5 : 5.5} strokeLinecap="round"
              strokeDasharray={segment.tunnel ? "7 7" : undefined} />
          </g>;
        })}
        <g className="tunnelLabel" transform="translate(378 198)">
          <rect width="132" height="34" rx="10" fill="rgba(15,23,42,.86)" stroke="rgba(148,163,184,.35)" />
          <text x="10" y="14" fill="#F1F5F9" fontSize="9.5" fontWeight="700">ATAL TUNNEL · 9.02 km</text>
          <text x="10" y="26" fill="#94A3B8" fontSize="8.5">Dashed = underground single tube</text>
        </g>
        <circle cx={MAP_POINTS.south_portal[0]} cy={MAP_POINTS.south_portal[1]} r="19" fill="none" stroke="#94A3B8" strokeOpacity=".3" strokeWidth="1.4" />
        <circle cx={MAP_POINTS.north_portal[0]} cy={MAP_POINTS.north_portal[1]} r="19" fill="none" stroke="#94A3B8" strokeOpacity=".3" strokeWidth="1.4" />
      </svg>

      {risk.checkpoints.map(item => {
        const point = corridorCheckpoint(item.checkpointId);
        const [x, y] = MAP_POINTS[item.checkpointId];
        return <button key={item.checkpointId} type="button" className="mapCheckpointPin"
          data-checkpoint={item.checkpointId} data-status={item.risk.status}
          aria-pressed={activeCheckpointId === item.checkpointId}
          aria-label={`${point.shortName} · ${STATUS_LABEL[item.risk.status]} · open Emergency and Report sheet`}
          style={{ left: `${x / MAP_WIDTH * 100}%`, top: `${y / MAP_HEIGHT * 100}%` }}
          onClick={() => openSheet(item.checkpointId)}>
          <i aria-hidden="true" />
          <span>{point.shortName}</span>
          <small>{STATUS_LABEL[item.risk.status]}</small>
        </button>;
      })}
      {groupHazardReports(reports).map(([checkpointId, items]) => {
        const [x, y] = MAP_POINTS[checkpointId];
        const latest = items[0]!;
        const point = corridorCheckpoint(checkpointId);
        const types = [...new Set(items.map(report => HAZARD_TYPE_LABELS[report.hazardType]))].join(", ");
        const label = `${items.length} active field ${items.length === 1 ? "report" : "reports"} at ${point.shortName}: ${types}. Latest ${sourceLabel(latest.source)}.`;
        return <span key={checkpointId} className="hazardPin" data-hazard-id={latest.id}
          data-hazard-count={items.length} data-checkpoint={checkpointId} data-hazard-type={latest.hazardType}
          aria-label={label} title={label}
          style={{ left: `${x / MAP_WIDTH * 100}%`, top: `calc(${y / MAP_HEIGHT * 100}% - clamp(36px, 12%, 52px))` }}>
          <ShieldAlert size={11} aria-hidden="true" />
          {items.length > 1 && <b>{items.length}</b>}
        </span>;
      })}
      <div className="mapLegend" aria-label="Risk legend">
        <span data-status="GO"><i />GO</span><span data-status="CAUTION"><i />CAUTION</span>
        <span data-status="NO_GO"><i />NO-GO</span><span data-status="CLOSED_LIKELY"><i />CLOSED</span>
      </div>
    </div>

    <div className="mapLowerGrid">
      <div className="elevationCard" data-freezing-kind={freeze.kind} data-freezing-altitude={freeze.altitudeM ?? ""}>
        <div className="elevationHead">
          <div>
            <h3>Elevation profile</h3>
            <p>0°C freezing level: <b>{freezeLabel}</b> · Tap a checkpoint to sync the map.</p>
          </div>
          <span className="elevSelected" data-checkpoint={activeCheckpointId} data-status={selectedRisk.risk.status}>
            <MapPin size={13} aria-hidden="true"/>{checkpoint.shortName} · {checkpoint.elevationM.toLocaleString("en-US")} m · {STATUS_LABEL[selectedRisk.risk.status]}
          </span>
        </div>
        <div className="elevationCanvas" ref={elevationCanvasRef}>
          <svg viewBox={`0 0 ${elevation.width} ${elevation.height}`} role="img"
            aria-label={`Elevation profile from Manali 2050 m to Sissu 3120 m with freezing line ${freezeLabel}`}>
            <defs>
              <linearGradient id="elevFill" x1="0" y1="0" x2="0" y2="1">
                <stop stopColor="#CBD5E1" stopOpacity=".55" /><stop offset="1" stopColor="#E2E8F0" stopOpacity=".08" />
              </linearGradient>
            </defs>
            <rect width={elevation.width} height={elevation.height} rx="12" fill="#F8FAFC" />
            {ELEVATION_GRID_M.map(elev => {
              const y = elevation.elevationToY(elev);
              return <g key={elev}>
                <line x1={elevation.plotLeft} x2={elevation.plotRight} y1={y} y2={y} stroke="#E2E8F0" strokeWidth="1" />
                <text x={elevation.plotLeft - 6} y={y + 3} textAnchor="end" fontSize={elevation.axisFontSize} fill="#64748B">{elev.toLocaleString("en-US")}m</text>
              </g>;
            })}
            <line x1={elevation.plotLeft} x2={elevation.plotRight} y1={elevation.plotBottom} y2={elevation.plotBottom} stroke="#CBD5E1" strokeWidth="1" />
            <path d={profileAreaPath} fill="url(#elevFill)" />
            <path d={profilePath} fill="none" stroke="#0F172A" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round" />
            <path d={tunnelProfilePath} fill="none" stroke="#64748B" strokeWidth="3" strokeDasharray="5 5" strokeLinecap="round" />
            <g className="elevFreeze" data-kind={freeze.kind}>
              <line x1={elevation.plotLeft} x2={elevation.plotRight} y1={freezeLineY} y2={freezeLineY} stroke="#DC2626" strokeWidth="1.5" strokeDasharray="7 5" />
              <line x1={elevation.plotRight} x2={elevation.freezeBadgeX} y1={freezeLineY} y2={freezeLineY} stroke="#DC2626" strokeWidth="1.2" />
              <g className="elevFreezeBadge">
                <rect x={elevation.freezeBadgeX} y={freezeBadgeTop} width={elevation.freezeBadgeWidth} height={freezeBadgeHeight} rx="6" fill="#FFFFFF" stroke="#FECACA" />
                {freezeBadgeLines.map((line, index) => <text key={line}
                  x={elevation.freezeBadgeX + elevation.freezeBadgeWidth / 2} y={freezeBadgeTop + 12 + index * 10}
                  textAnchor="middle" fontSize={index === 0 ? 10 : 8} fontWeight={index === 0 ? 700 : 500}
                  fill={index === 0 ? "#B91C1C" : "#475569"}>{line}</text>)}
              </g>
            </g>
            {elevation.points.map(({ checkpoint: point, x, y }, index) => {
              const lines = elevation.compact ? point.shortName.split(" ") : [point.shortName];
              const row = elevation.compact ? index % 2 : 0;
              const anchor = index === 0 || index === elevation.points.length - 1 ? "start" : "middle";
              const labelY = elevation.labelFirstBaseline + row * elevation.labelRowStagger;
              return <g key={point.id} className="elevCheckpoint" data-checkpoint={point.id} data-label-row={row}>
                <line x1={x} x2={x} y1={y} y2={elevation.plotBottom} stroke="#CBD5E1" strokeWidth="1" strokeDasharray="2 3" />
                <text x={x} y={labelY} textAnchor={anchor} fontSize={elevation.labelFontSize} fontWeight="600" fill="#475569">
                  {lines.map((line, lineIndex) => <tspan key={line} x={x} dy={lineIndex === 0 ? 0 : elevation.labelLineHeight}>{line}</tspan>)}
                </text>
              </g>;
            })}
          </svg>
          {elevation.points.filter(({ checkpoint: item }) => availableIds.has(item.id)).map(({ checkpoint: item, x, y }) => {
            const pointStatus = statusById.get(item.id) ?? "GO";
            return <button key={item.id} type="button" className="elevationPin"
              data-checkpoint={item.id} data-status={pointStatus} aria-pressed={activeCheckpointId === item.id}
              data-tooltip={y > (elevation.plotTop + elevation.plotBottom) / 2 ? "above" : "below"}
              aria-label={`${item.shortName} · ${item.elevationM} m · ${STATUS_LABEL[pointStatus]}`}
              style={{ left: `${x / elevation.width * 100}%`, top: `${y / elevation.height * 100}%` }}
              onClick={() => setSelectedCheckpoint(item.id)}>
              <i aria-hidden="true" /><span>{item.elevationM.toLocaleString("en-US")} m</span>
            </button>;
          })}
        </div>
        <div className="elevationReading">
          <span>Selected <b>{checkpoint.shortName}</b></span>
          <span><b>{selectedPoint.tempC.toFixed(1).replace("-", "−")}°C</b> air at +{hourOffset}h</span>
          <span><b>{selectedPoint.snowCmPerHr.toFixed(2)} cm/hr</b> snow</span>
          <span>{visibilityAvailable ? <><b>{Math.round(selectedPoint.visibilityM).toLocaleString("en-US")} m</b> visibility</> : <>Visibility <b>not reported</b></>}</span>
        </div>
      </div>

      <aside className="hazardPanel" aria-label="Recent field hazard reports">
        <div className="hazardPanelHead">
          <div>
            <h3><ShieldAlert size={16} aria-hidden="true"/>Field hazard reports</h3>
            <p>{hazardFeedHeadline(hazardLoading, hazardOffline, feedSource)}</p>
          </div>
          <span className="hazardCount" data-hazard-count={reports.length}>{reports.length} active</span>
        </div>
        {reports.length === 0 ? <p className="hazardEmpty" role="status">No field reports in the last 6 hours. Use Emergency &amp; Report to submit one.</p>
        : <ul className="hazardList">
          {reports.slice(0, 6).map(report => <li key={report.id} data-hazard-id={report.id} data-checkpoint={report.checkpointId}
            data-hazard-type={report.hazardType}>
            <span className={"hazardType type-" + report.hazardType}>{HAZARD_TYPE_LABELS[report.hazardType]}</span>
            <b>{corridorCheckpoint(report.checkpointId).shortName}</b>
            <small>{formatIstClock(report.reportedAtUtc)} IST · {sourceLabel(report.source)}{report.note ? " · " + report.note : ""}</small>
          </li>)}
        </ul>}
      </aside>
    </div>

    <dialog ref={dialogRef} className="emergencySheet" aria-labelledby="emergency-title"
      onCancel={event => { event.preventDefault(); setSheetOpen(false); }}
      onClick={event => { if (event.target === event.currentTarget) setSheetOpen(false); }}>
      <header className="emergencyHead">
        <div>
          <span className="emergencyKicker"><Siren size={13} aria-hidden="true"/>Mountain Emergency &amp; Field Sheet</span>
          <h2 id="emergency-title">{checkpoint.name}</h2>
          <p>{formatCoordinates(checkpoint.latitude, checkpoint.longitude)} · {checkpoint.elevationM.toLocaleString("en-US")} m · km {checkpoint.km} · {STATUS_LABEL[selectedRisk.risk.status]}</p>
        </div>
        <button type="button" className="overlayClose" aria-label="Close emergency sheet" onClick={() => setSheetOpen(false)}><X size={20}/></button>
      </header>
      <div className="emergencyBody">
        <section className="emergencyBlock" aria-label="Coordinates and copy">
          <div className="emergencyRow">
            <div>
              <small>Exact GPS coordinates</small>
              <b data-coordinates={`${checkpoint.latitude.toFixed(4)},${checkpoint.longitude.toFixed(4)}`}>
                {formatCoordinates(checkpoint.latitude, checkpoint.longitude)}
              </b>
            </div>
            <button type="button" className="emergencyCopy" onClick={() => void copyText(`${checkpoint.latitude.toFixed(4)}, ${checkpoint.longitude.toFixed(4)}`, "Coordinates")}>
              <Copy size={14} aria-hidden="true"/>Copy Coordinates
            </button>
          </div>
          <p className="emergencyNote">Road access remains unverified. {simulated ? "Scenario" : "Forecast"}: {forecastLabel} (+{hourOffset}h · {clock} IST) · {vehicleText} · {selectedRisk.risk.humanEquivalent}</p>
        </section>

        <section className="emergencyBlock" aria-label="Verified emergency contacts">
          <h3><Phone size={15} aria-hidden="true"/>Verified emergency contacts</h3>
          <div className="emergencyContacts">
            {EMERGENCY_CONTACTS.map(contact => <a key={contact.id} href={`tel:${contact.number}`} data-contact={contact.id}>
              <span>{contact.label}</span><b>{contact.number}</b>
            </a>)}
          </div>
        </section>

        <section className="emergencyBlock fuelBlock" aria-label="Fuel and shelter reality check">
          <h3><Fuel size={15} aria-hidden="true"/>Fuel &amp; shelter reality check</h3>
          <ul>{FUEL_WARNINGS.map(warning => <li key={warning}>{warning}</li>)}</ul>
        </section>

        <section className="emergencyBlock" aria-label="SOS copy template">
          <div className="emergencyRow">
            <div>
              <small>Pre-formatted authority / SOS message</small>
              <code className="sosPreview">{sosText}</code>
            </div>
            <button type="button" className="emergencyCopy sosButton" onClick={() => void copyText(sosText, "SOS message")}>
              <Copy size={14} aria-hidden="true"/>Copy SOS template
            </button>
          </div>
        </section>

        <section className="emergencyBlock" aria-label="Report a field hazard">
          <h3><Send size={15} aria-hidden="true"/>Report a field hazard · {checkpoint.shortName}</h3>
          <form className="hazardForm" onSubmit={event => void submitReport(event)}>
            <label>
              <span>Hazard type</span>
              <select value={hazardType} aria-label="Hazard type" onChange={event => setHazardType(event.target.value as HazardType)}>
                {HAZARD_TYPES.map(type => <option key={type} value={type}>{HAZARD_TYPE_LABELS[type]}</option>)}
              </select>
            </label>
            <label>
              <span>Note (optional)</span>
              <input type="text" maxLength={240} value={note} aria-label="Hazard note (optional)"
                placeholder="e.g. black ice across shaded curve" onChange={event => setNote(event.target.value)} />
            </label>
            <button type="submit" className="hazardSubmit" disabled={submitting}>
              <ShieldAlert size={15} aria-hidden="true"/>{submitting ? "Reporting…" : "Submit field report"}
            </button>
          </form>
          <p className="hazardFootnote">Field reports are validated, rate-limited by IP and stored with a 6-hour TTL. In Replay or offline mode a report is stored locally and clearly labelled not synced.</p>
        </section>

        {copyStatus && <p className="emergencyStatus" role="status">{copyStatus}</p>}
        {submitStatus && <p className="emergencyStatus success" role="status">{submitStatus}</p>}
        {submitError && <p className="emergencyStatus error" role="alert">{submitError}</p>}
      </div>
    </dialog>
  </section>;
}


