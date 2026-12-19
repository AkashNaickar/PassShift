import {
  CORRIDOR_CHECKPOINTS, CORRIDOR_ORDER, CORRIDOR_SEGMENTS, ONE_WAY_TRAVEL_MINUTES,
  ONE_WAY_TRAVEL_HOURS, VEHICLE_PROFILES, corridorCheckpoint,
  type CorridorCheckpointId, type VehicleClassId
} from "./constants";
import type { HourlyCorridorForecast, HourlyCorridorPoint } from "./types";

export type CheckpointStatus = "GO" | "CAUTION" | "NO_GO" | "CLOSED_LIKELY";
export type BlackIceRisk = "LOW" | "MODERATE" | "HIGH";
export type ProviderSpread = "AGREE" | "DIVERGENT" | "WHIPSAW";

export interface ForecastPointInput {
  snowCmPerHr: number;
  tempC: number;
  windKmh: number;
  visibilityM?: number;
  humidityPct?: number;
  dewPointSpreadC?: number;
  recentSnow24hCm?: number;
  providerSnowCm?: readonly number[];
}

export interface CheckpointRisk {
  checkpointId?: CorridorCheckpointId;
  vehicleProfile: VehicleClassId;
  status: CheckpointStatus;
  blackIceRisk: BlackIceRisk;
  providerSpreadScore: ProviderSpread;
  humanEquivalent: string;
  reasons: string[];
  effectiveSnowCm: number;
  maxSnowCm: number;
  maxWindKmh: number;
}

export const STATUS_SEVERITY: Record<CheckpointStatus, number> = {
  GO: 0, CAUTION: 1, NO_GO: 2, CLOSED_LIKELY: 3
};

export function worstStatus(statuses: readonly CheckpointStatus[]): CheckpointStatus {
  if (!statuses.length) return "GO";
  return statuses.reduce((worst, status) =>
    STATUS_SEVERITY[status] > STATUS_SEVERITY[worst] ? status : worst, "GO" as CheckpointStatus);
}

const round2 = (value: number) => Number(value.toFixed(2));

export function blackIceRiskFor(point: Pick<ForecastPointInput,
  "tempC" | "humidityPct" | "dewPointSpreadC" | "recentSnow24hCm" | "snowCmPerHr">): BlackIceRisk {
  const recentSnow = point.recentSnow24hCm ?? 0;
  const humidity = point.humidityPct ?? 0;
  const spread = point.dewPointSpreadC ?? 99;
  const moisture = recentSnow > 0 || humidity >= 75 || spread <= 2;
  if (point.tempC <= 1 && point.tempC >= -6 && moisture) return "HIGH";
  if (point.tempC <= 3 && point.tempC >= -8 && (recentSnow > 0 || humidity >= 65 || spread <= 3)) return "MODERATE";
  return "LOW";
}

/** Deterministic disagreement score across upstream provider estimates. */
// ---------------------------------------------------------------------------
// Road-surface classification (visual cue for the Snow & Visibility Lens)
// ---------------------------------------------------------------------------

export type RoadSurface = "DRY_ASPHALT" | "WET_SLUSH" | "PACKED_SNOW" | "GLAZED_BLACK_ICE";
export const ROAD_SURFACE_LABELS: Record<RoadSurface, string> = {
  DRY_ASPHALT: "Dry Asphalt",
  WET_SLUSH: "Wet Slush",
  PACKED_SNOW: "Packed Snow",
  GLAZED_BLACK_ICE: "Glazed Black Ice"
};

export function classifyRoadSurface(point: Pick<ForecastPointInput,
  "snowCmPerHr" | "tempC" | "humidityPct" | "dewPointSpreadC" | "recentSnow24hCm">): RoadSurface {
  const rate = Math.max(0, point.snowCmPerHr);
  const recent = Math.max(0, point.recentSnow24hCm ?? 0);
  if (rate >= 1.5 || recent >= 12) return "PACKED_SNOW";
  if (rate >= 0.25) return "WET_SLUSH";
  if (blackIceRiskFor(point) === "HIGH") return "GLAZED_BLACK_ICE";
  if (recent > 0 && point.tempC > 0) return "WET_SLUSH";
  return "DRY_ASPHALT";
}

export function providerSpreadScore(values: readonly number[]): ProviderSpread {
  if (values.length < 2) return "AGREE";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = round2(max - min);
  if (range < 1.5) return "AGREE";
  if (values.length >= 3) {
    const deltas = values.slice(1).map((value, index) => value - values[index]!);
    const wentUp = deltas.some(delta => delta >= 0.75);
    const wentDown = deltas.some(delta => delta <= -0.75);
    const net = Math.abs(values.at(-1)! - values[0]!);
    if (wentUp && wentDown && net < 1.5) return "WHIPSAW";
  }
  return "DIVERGENT";
}

function humanEquivalentFor(point: ForecastPointInput, vehicle: VehicleClassId,
  status: CheckpointStatus, ice: BlackIceRisk, spread: ProviderSpread, effectiveSnow: number) {
  const profile = VEHICLE_PROFILES[vehicle];
  const temp = point.tempC.toFixed(1).replace("-", "−");
  const vis = point.visibilityM ?? 20000;
  const wind = point.windKmh;
  if (status === "CLOSED_LIKELY") {
    if (vis < 120) return `${Math.round(vis)} m visibility = whiteout; portal closure likely for ${profile.label}.`;
    return `${effectiveSnow.toFixed(0)} cm fresh snow = portal closure likely; ${profile.label} cannot proceed.`;
  }
  if (effectiveSnow > profile.maxSnowCm && ice === "HIGH") {
    return `${effectiveSnow.toFixed(1)} cm fresh snow and ${temp}°C = wheel-hub deep for hatchbacks plus black ice; ${profile.label} limit is ${profile.maxSnowCm} cm.`;
  }
  if (ice === "HIGH") {
    const depth = effectiveSnow > 0 ? `${effectiveSnow.toFixed(1)} cm snow` : "0 cm active snow";
    return `${depth}, ${temp}°C with refreeze/moisture = mirror-slick black ice; ${profile.blackIceSafe ? "chains and 4×4 only" : "unsafe for " + profile.label}.`;
  }
  if (effectiveSnow > profile.maxSnowCm) {
    return `${effectiveSnow.toFixed(1)} cm fresh snow = ${effectiveSnow >= 10 ? "wheel-hub deep for hatchbacks" : "bumper-deep"}; ${profile.label} limit is ${profile.maxSnowCm} cm.`;
  }
  if (wind >= profile.maxWindKmh * 0.75) {
    return `${wind.toFixed(0)} km/h gusts = crosswind and blown-snow risk for ${profile.label} (limit ${profile.maxWindKmh} km/h).`;
  }
  if (effectiveSnow > 0 || (point.snowCmPerHr ?? 0) > 0) {
    return `${Math.max(effectiveSnow, point.snowCmPerHr * 3).toFixed(1)} cm fresh snow at ${temp}°C = ${point.snowCmPerHr >= 1.5 ? "rapid accumulation" : "light cover"} for ${profile.label}.`;
  }
  if (spread === "WHIPSAW") {
    return `Providers whipsaw on this hour; ${profile.label} should wait for a verified update.`;
  }
  return `0 cm active snow, ${temp}°C — dry corridor for ${profile.label}.`;
}

export function evaluateCheckpointRisk(point: ForecastPointInput, vehicleClass: VehicleClassId): CheckpointRisk {
  const profile = VEHICLE_PROFILES[vehicleClass];
  if (!profile) throw new Error("Unknown vehicle profile");
  const rate = Math.max(0, point.snowCmPerHr);
  const wind = Math.max(0, point.windKmh);
  const vis = Math.max(0, point.visibilityM ?? 20000);
  const recentSnow = Math.max(0, point.recentSnow24hCm ?? 0);
  const effectiveSnow = round2(Math.max(recentSnow, rate * 3));
  const ice = blackIceRiskFor(point);
  const spread = providerSpreadScore(point.providerSnowCm ?? []);
  const reasons: string[] = [];
  let status: CheckpointStatus = "GO";

  const closureLimit = Math.max(28, profile.maxSnowCm + 8);
  if (effectiveSnow > closureLimit || wind >= profile.maxWindKmh + 15 || vis < 60 ||
    (rate >= 5 && vis < 120)) {
    status = "CLOSED_LIKELY";
    if (effectiveSnow > closureLimit) reasons.push(`snow ${effectiveSnow.toFixed(1)} cm exceeds closure limit`);
    if (vis < 60) reasons.push(`visibility ${Math.round(vis)} m`);
    if (wind >= profile.maxWindKmh + 15) reasons.push(`wind ${wind.toFixed(0)} km/h`);
    if (rate >= 5 && vis < 120) reasons.push(`snowfall rate ${rate.toFixed(1)} cm/hr`);
  } else if (effectiveSnow > profile.maxSnowCm || wind > profile.maxWindKmh || vis < 150 ||
    (ice === "HIGH" && !profile.blackIceSafe)) {
    status = "NO_GO";
    if (effectiveSnow > profile.maxSnowCm) reasons.push(`snow ${effectiveSnow.toFixed(1)} cm > ${profile.maxSnowCm} cm limit`);
    if (wind > profile.maxWindKmh) reasons.push(`wind ${wind.toFixed(0)} km/h > ${profile.maxWindKmh} km/h limit`);
    if (vis < 150) reasons.push(`visibility ${Math.round(vis)} m`);
    if (ice === "HIGH" && !profile.blackIceSafe) reasons.push("black ice HIGH without 4×4/chains");
  } else if (effectiveSnow > 0 || rate > 0 || ice !== "LOW" || spread !== "AGREE" ||
    wind >= profile.maxWindKmh * 0.75 || vis < 1200) {
    status = "CAUTION";
    if (effectiveSnow > 0 || rate > 0) reasons.push(`snow ${effectiveSnow.toFixed(1)} cm`);
    if (ice !== "LOW") reasons.push(`black ice ${ice}`);
    if (spread !== "AGREE") reasons.push(`providers ${spread}`);
    if (wind >= profile.maxWindKmh * 0.75) reasons.push(`wind ${wind.toFixed(0)} km/h`);
    if (vis < 1200) reasons.push(`visibility ${Math.round(vis)} m`);
  }

  return {
    vehicleProfile: vehicleClass,
    status, blackIceRisk: ice, providerSpreadScore: spread,
    humanEquivalent: humanEquivalentFor(point, vehicleClass, status, ice, spread, effectiveSnow),
    reasons, effectiveSnowCm: effectiveSnow,
    maxSnowCm: profile.maxSnowCm, maxWindKmh: profile.maxWindKmh
  };
}

// ---------------------------------------------------------------------------
// Hourly forecast lookup + corridor evaluation
// ---------------------------------------------------------------------------

export function findHourPoint(forecast: HourlyCorridorForecast, checkpointId: CorridorCheckpointId,
  hourOffset: number) {
  const available = forecast.hours.filter(point => point.checkpointId === checkpointId);
  if (!available.length) throw new Error("Missing forecast point for " + checkpointId);
  let nearest = available[0]!;
  let bestDistance = Infinity;
  for (const point of available) {
    const distance = Math.abs(point.hourOffset - hourOffset);
    if (distance < bestDistance || (distance === bestDistance && point.hourOffset < nearest.hourOffset)) {
      nearest = point; bestDistance = distance;
    }
  }
  return nearest;
}

export interface HourCorridorRisk {
  hourOffset: number;
  timeIso: string;
  checkpoints: { checkpointId: CorridorCheckpointId; point: HourlyCorridorPoint; risk: CheckpointRisk }[];
  worstStatus: CheckpointStatus;
  worstCheckpoint: CorridorCheckpointId;
  blackIceRisk: BlackIceRisk;
  providerSpreadScore: ProviderSpread;
}

export function evaluateCorridorHour(forecast: HourlyCorridorForecast, hourOffset: number,
  vehicleClass: VehicleClassId): HourCorridorRisk {
  const roundedHour = Math.round(hourOffset);
  const checkpoints = CORRIDOR_ORDER.map(checkpointId => {
    const point = findHourPoint(forecast, checkpointId, roundedHour);
    return { checkpointId, point, risk: evaluateCheckpointRisk(point, vehicleClass) };
  });
  let worst = checkpoints[0]!;
  for (const item of checkpoints) {
    if (STATUS_SEVERITY[item.risk.status] > STATUS_SEVERITY[worst.risk.status] ||
      (item.risk.status === worst.risk.status && item.point.snowCmPerHr > worst.point.snowCmPerHr)) worst = item;
  }
  const iceRank: Record<BlackIceRisk, number> = { LOW: 0, MODERATE: 1, HIGH: 2 };
  const worstIce = checkpoints.reduce<BlackIceRisk>((worstIce, item) =>
    iceRank[item.risk.blackIceRisk] > iceRank[worstIce] ? item.risk.blackIceRisk : worstIce, "LOW");
  const spreadRank: Record<ProviderSpread, number> = { AGREE: 0, DIVERGENT: 1, WHIPSAW: 2 };
  const worstSpread = checkpoints.reduce<ProviderSpread>((worstSpread, item) =>
    spreadRank[item.risk.providerSpreadScore] > spreadRank[worstSpread] ? item.risk.providerSpreadScore : worstSpread, "AGREE");
  return {
    hourOffset: roundedHour, timeIso: hourIso(forecast.baseTimeIso, roundedHour),
    checkpoints, worstStatus: worst.risk.status, worstCheckpoint: worst.checkpointId,
    blackIceRisk: worstIce, providerSpreadScore: worstSpread
  };
}

// ---------------------------------------------------------------------------
// Best crossing window
// ---------------------------------------------------------------------------

export interface BestCrossingWindow {
  status: CheckpointStatus;
  startIso: string;
  endIso: string;
  startHourOffset: number;
  endHourOffset: number;
  headline: string;
  reason: string;
  worstCheckpoint: CorridorCheckpointId | null;
  confidence: number;
  providerAgreement: ProviderSpread;
  hasPlanableWindow: boolean;
}

export function hourIso(baseTimeIso: string, hourOffset: number) {
  const instant = Date.parse(baseTimeIso) + hourOffset * 3_600_000;
  return new Date(Math.round(instant / 60_000) * 60_000).toISOString();
}

/** Format an instant as 24-hour IST (UTC+05:30). Deterministic, locale independent. */
export function formatIstClock(iso: string) {
  const shifted = new Date(Date.parse(iso) + 330 * 60_000);
  const hours = String(shifted.getUTCHours()).padStart(2, "0");
  const minutes = String(shifted.getUTCMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

export function formatIstRange(startIso: string, endIso: string) {
  return `${formatIstClock(startIso)}–${formatIstClock(endIso)}`;
}

export function computeBestCrossingWindow(forecast: HourlyCorridorForecast,
  vehicleClass: VehicleClassId, forwardHours = 36): BestCrossingWindow {
  const hours = Array.from({ length: forwardHours }, (_, hourOffset) => hourOffset);
  const evaluations = hours.map(hourOffset => evaluateCorridorHour(forecast, hourOffset, vehicleClass));
  const worstByHour = evaluations.map(item => STATUS_SEVERITY[item.worstStatus]);

  function longestSegment(predicate: (hourOffset: number) => boolean) {
    let best: { start: number; end: number } | null = null;
    let start = -1;
    for (let i = 0; i <= hours.length; i++) {
      const ok = i < hours.length && predicate(hours[i]!);
      if (ok && start < 0) start = i;
      if (!ok && start >= 0) {
        const end = i - 1;
        if (!best || end - start > best.end - best.start) best = { start, end };
        start = -1;
      }
    }
    return best as { start: number; end: number } | null;
  }

  const goSegment = longestSegment(hour => worstByHour[hour] === 0);
  const cautionSegment = longestSegment(hour => worstByHour[hour] === 1);
  let segment: { start: number; end: number } | null = goSegment ?? cautionSegment;
  let status: CheckpointStatus = goSegment ? "GO" : cautionSegment ? "CAUTION" : "NO_GO";
  if (!segment) {
    const minimum = Math.min(...worstByHour);
    segment = longestSegment(hour => worstByHour[hour] === minimum);
    const evaluation = evaluations[segment!.start];
    status = evaluation?.worstStatus ?? "CLOSED_LIKELY";
  }
  const chosen = segment!;
  const windowEvals = evaluations.slice(chosen.start, chosen.end + 1);
  const startHourOffset = chosen.start;
  const endHourOffset = chosen.end + 1;
  const startIso = hourIso(forecast.baseTimeIso, startHourOffset);
  const endIso = hourIso(forecast.baseTimeIso, endHourOffset);
  const windowWorst = worstStatus(windowEvals.map(item => item.worstStatus));

  const counts = new Map<CorridorCheckpointId, { count: number; snow: number }>();
  for (const evaluation of windowEvals) {
    for (const item of evaluation.checkpoints) {
      if (item.risk.status !== windowWorst) continue;
      const current = counts.get(item.checkpointId) ?? { count: 0, snow: 0 };
      current.count += 1;
      current.snow = Math.max(current.snow, item.point.snowCmPerHr);
      counts.set(item.checkpointId, current);
    }
  }
  let worstCheckpoint: CorridorCheckpointId | null = null;
  if (counts.size) {
    const ranked = [...counts.entries()].sort((a, b) => b[1].count - a[1].count || b[1].snow - a[1].snow);
    worstCheckpoint = ranked[0]![0];
  }
  const spreadRank: Record<ProviderSpread, number> = { AGREE: 0, DIVERGENT: 1, WHIPSAW: 2 };
  const providerAgreement = windowEvals.reduce<ProviderSpread>((worstSpread, evaluation) =>
    spreadRank[evaluation.providerSpreadScore] > spreadRank[worstSpread] ? evaluation.providerSpreadScore : worstSpread, "AGREE");
  const anyHighIce = windowEvals.some(evaluation => evaluation.blackIceRisk === "HIGH");
  const anyLowVisibility = windowEvals.some(evaluation => Math.min(...evaluation.checkpoints.map(item => item.point.visibilityM)) < 500);
  const confidence = Math.max(0, Math.min(1, round2(1
    - (providerAgreement === "WHIPSAW" ? 0.3 : providerAgreement === "DIVERGENT" ? 0.15 : 0)
    - (anyHighIce ? 0.2 : 0)
    - (anyLowVisibility ? 0.1 : 0)
    - (status === "CAUTION" ? 0.15 : status === "NO_GO" ? 0.35 : status === "CLOSED_LIKELY" ? 0.5 : 0))));

  const planable = status === "GO" || status === "CAUTION";
  const checkpointLabel = worstCheckpoint ? corridorCheckpoint(worstCheckpoint).shortName : null;
  const reason = planable
    ? status === "GO"
      ? `All six checkpoints stay GO for ${endHourOffset - startHourOffset} consecutive hours.`
      : `No full GO window; caution at ${checkpointLabel ?? "the corridor"} for ${endHourOffset - startHourOffset} consecutive hours.`
    : `No GO or CAUTION corridor window; ${checkpointLabel ?? "portals"} reaches ${windowWorst}. Check official advisories.`;
  return {
    status: planable ? status : windowWorst,
    startIso, endIso, startHourOffset, endHourOffset,
    headline: planable ? `${formatIstRange(startIso, endIso)} IST · ${status.replace("_", "-")}`
      : `No safe window · ${windowWorst.replace("_", " ")}`,
    reason, worstCheckpoint, confidence, providerAgreement, hasPlanableWindow: planable
  };
}

// ---------------------------------------------------------------------------
// Round-trip exposure & return-trap simulator
// ---------------------------------------------------------------------------

export type TripDirection = "MANALI_TO_SISSU" | "SISSU_TO_MANALI";

export interface RoundTripParams {
  departureHourOffset: number;
  dwellHours: number;
  vehicleProfile: VehicleClassId;
  direction: TripDirection;
}

export interface RoundTripSample {
  checkpointId: CorridorCheckpointId;
  label: string;
  timeIso: string;
  hourOffset: number;
  status: CheckpointStatus;
  blackIceRisk: BlackIceRisk;
  providerSpreadScore: ProviderSpread;
  snowCmPerHr: number;
  recentSnow24hCm: number;
  tempC: number;
  windKmh: number;
  visibilityM: number;
}

export interface RoundTripResult {
  direction: TripDirection;
  vehicleProfile: VehicleClassId;
  departureHourOffset: number;
  dwellHours: number;
  outbound: RoundTripSample[];
  dwell: { at: CorridorCheckpointId; startIso: string; endIso: string; hours: number };
  inbound: RoundTripSample[];
  outboundWorst: CheckpointStatus;
  returnWorst: CheckpointStatus;
  returnTripTrap: boolean;
  trapCheckpoint: CorridorCheckpointId | null;
  trapTimeIso: string | null;
  trapMessage: string;
  recommendedTurnbackTimeIso: string | null;
  recommendedDwellHours: number | null;
  recommendedDepartureHourOffset: number | null;
  exposure: {
    peakSnowRateCmHr: number;
    lowestTempC: number;
    blackIceExposureMinutes: number;
    providerDisagreement: ProviderSpread;
  };
}

/** Ordered waypoints and minutes from leg origin for each direction. */
export function tripWaypoints(direction: TripDirection) {
  const forward = new Map<CorridorCheckpointId, number>();
  let cursor = 0;
  forward.set(CORRIDOR_ORDER[0]!, 0);
  for (const segment of CORRIDOR_SEGMENTS) { cursor += segment.minutes; forward.set(segment.to, cursor); }
  if (direction === "MANALI_TO_SISSU") {
    return CORRIDOR_ORDER.map(id => ({ checkpointId: id, minutes: forward.get(id)! }));
  }
  return [...CORRIDOR_ORDER].reverse().map(id => ({ checkpointId: id, minutes: ONE_WAY_TRAVEL_MINUTES - forward.get(id)! }));
}

function legSamples(forecast: HourlyCorridorForecast, direction: TripDirection,
  legStartHour: number, vehicleClass: VehicleClassId): RoundTripSample[] {
  return tripWaypoints(direction).map(({ checkpointId, minutes }) => {
    const hourOffset = legStartHour + minutes / 60;
    const point = findHourPoint(forecast, checkpointId, hourOffset);
    const risk = evaluateCheckpointRisk(point, vehicleClass);
    return {
      checkpointId, label: corridorCheckpoint(checkpointId).shortName,
      timeIso: hourIso(forecast.baseTimeIso, hourOffset), hourOffset,
      status: risk.status, blackIceRisk: risk.blackIceRisk, providerSpreadScore: risk.providerSpreadScore,
      snowCmPerHr: point.snowCmPerHr, recentSnow24hCm: point.recentSnow24hCm,
      tempC: point.tempC, windKmh: point.windKmh, visibilityM: point.visibilityM
    };
  });
}

function legStatuses(forecast: HourlyCorridorForecast, direction: TripDirection,
  legStartHour: number, vehicleClass: VehicleClassId) {
  return tripWaypoints(direction).map(({ checkpointId, minutes }) => {
    const point = findHourPoint(forecast, checkpointId, legStartHour + minutes / 60);
    return evaluateCheckpointRisk(point, vehicleClass).status;
  });
}

function blackIceDrivingMinutes(forecast: HourlyCorridorForecast, direction: TripDirection,
  legStartHour: number) {
  const segments = direction === "MANALI_TO_SISSU" ? CORRIDOR_SEGMENTS : [...CORRIDOR_SEGMENTS].reverse();
  let cumulative = 0;
  let minutes = 0;
  for (const segment of segments) {
    const from: CorridorCheckpointId = direction === "MANALI_TO_SISSU" ? segment.from : segment.to;
    const point = findHourPoint(forecast, from, legStartHour + cumulative / 60);
    if (blackIceRiskFor(point) === "HIGH") minutes += segment.minutes;
    cumulative += segment.minutes;
  }
  return minutes;
}

export function simulateRoundTrip(forecast: HourlyCorridorForecast, params: RoundTripParams): RoundTripResult {
  const { direction, vehicleProfile, dwellHours } = params;
  const departureHourOffset = Number(params.departureHourOffset.toFixed(2));
  const profile = VEHICLE_PROFILES[vehicleProfile];
  if (!profile) throw new Error("Unknown vehicle profile");
  if (!Number.isFinite(departureHourOffset) || departureHourOffset < 0) throw new Error("Invalid departure hour");
  if (!Number.isFinite(dwellHours) || dwellHours < 0) throw new Error("Invalid dwell time");

  const destination = direction === "MANALI_TO_SISSU" ? "sissu" : "manali";
  const outbound = legSamples(forecast, direction, departureHourOffset, vehicleProfile);
  const arrivalHour = departureHourOffset + ONE_WAY_TRAVEL_HOURS;
  const returnDepartureHour = arrivalHour + dwellHours;
  const returnDirection: TripDirection = direction === "MANALI_TO_SISSU" ? "SISSU_TO_MANALI" : "MANALI_TO_SISSU";
  const inbound = legSamples(forecast, returnDirection, returnDepartureHour, vehicleProfile);

  const outboundWorst = worstStatus(outbound.map(sample => sample.status));
  const returnWorst = worstStatus(inbound.map(sample => sample.status));
  const outboundSafe = outboundWorst === "GO" || outboundWorst === "CAUTION";
  const returnBad = returnWorst === "NO_GO" || returnWorst === "CLOSED_LIKELY";
  const returnTripTrap = outboundSafe && returnBad;
  const failing = inbound.find(sample => sample.status === "NO_GO" || sample.status === "CLOSED_LIKELY");
  const trapCheckpoint = returnTripTrap ? failing?.checkpointId ?? null : null;
  const trapTimeIso = returnTripTrap && failing ? failing.timeIso : null;

  // Scan backwards in 30-minute dwell steps for the latest return that clears NO_GO / CLOSED_LIKELY.
  let recommendedDwell: number | null = null;
  for (let dwell = dwellHours; dwell >= 0; dwell -= 0.5) {
    const candidate = Math.round(dwell * 2) / 2;
    const candidateDeparture = arrivalHour + candidate;
    const candidateWorst = worstStatus(legStatuses(forecast, returnDirection, candidateDeparture, vehicleProfile));
    if (candidateWorst === "GO" || candidateWorst === "CAUTION") { recommendedDwell = candidate; break; }
  }
  const recommendedTurnbackTimeIso = recommendedDwell === null ? null : hourIso(forecast.baseTimeIso, arrivalHour + recommendedDwell);

  let trapMessage: string;
  if (returnTripTrap) {
    const label = failing ? corridorCheckpoint(failing.checkpointId).shortName : "the return corridor";
    const time = trapTimeIso ? formatIstClock(trapTimeIso) : "--:--";
    trapMessage = `${label} turns ${failing?.status ?? returnWorst} around ${time} IST on the return leg. You could be stranded beyond the tunnel.`;
  } else if (!outboundSafe) {
    trapMessage = `Outbound is already ${outboundWorst}; no return-trap delta applies. Reconsider the departure.`;
  } else {
    trapMessage = `Return leg stays ${returnWorst} for this timing. Check official advisories before departure.`;
  }

  const spreadRank: Record<ProviderSpread, number> = { AGREE: 0, DIVERGENT: 1, WHIPSAW: 2 };
  const allSamples = [...outbound, ...inbound];
  const providerDisagreement = allSamples.reduce<ProviderSpread>((worst, sample) =>
    spreadRank[sample.providerSpreadScore] > spreadRank[worst] ? sample.providerSpreadScore : worst, "AGREE");
  const exposure = {
    peakSnowRateCmHr: round2(Math.max(0, ...allSamples.map(sample => sample.snowCmPerHr))),
    lowestTempC: round2(Math.min(...allSamples.map(sample => sample.tempC))),
    blackIceExposureMinutes: blackIceDrivingMinutes(forecast, direction, departureHourOffset) +
      blackIceDrivingMinutes(forecast, returnDirection, returnDepartureHour),
    providerDisagreement
  };

  return {
    direction, vehicleProfile, departureHourOffset, dwellHours,
    outbound,
    dwell: {
      at: destination,
      startIso: hourIso(forecast.baseTimeIso, arrivalHour),
      endIso: hourIso(forecast.baseTimeIso, returnDepartureHour),
      hours: dwellHours
    },
    inbound,
    outboundWorst, returnWorst, returnTripTrap,
    trapCheckpoint, trapTimeIso, trapMessage,
    recommendedTurnbackTimeIso,
    recommendedDwellHours: recommendedDwell,
    recommendedDepartureHourOffset: recommendedDwell === null ? null : departureHourOffset,
    exposure
  };
}

// ---------------------------------------------------------------------------
// Freezing level helper across six checkpoints
// ---------------------------------------------------------------------------

export interface FreezingLevelResult {
  kind: "level" | "above" | "below";
  altitudeM: number | null;
  label: string;
}

export function freezingLevelAtHour(forecast: HourlyCorridorForecast, hourOffset: number): FreezingLevelResult {
  const points = CORRIDOR_CHECKPOINTS.map(checkpoint => {
    const point = findHourPoint(forecast, checkpoint.id, hourOffset);
    return { elevationM: checkpoint.elevationM, tempC: point.tempC };
  });
  if (points.every(point => point.tempC > 0)) {
    return { kind: "above", altitudeM: null, label: "0°C above 3,120 m" };
  }
  if (points.every(point => point.tempC <= 0)) {
    return { kind: "below", altitudeM: null, label: "0°C below 2,050 m" };
  }
  let altitude = points[0]!.elevationM;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if ((a.tempC > 0) !== (b.tempC > 0)) {
      altitude = a.elevationM + (0 - a.tempC) / (b.tempC - a.tempC) * (b.elevationM - a.elevationM);
      break;
    }
  }
  const altitudeM = Math.round(altitude / 10) * 10;
  return { kind: "level", altitudeM, label: `0°C air · ~${altitudeM.toLocaleString("en-US")} m` };
}
