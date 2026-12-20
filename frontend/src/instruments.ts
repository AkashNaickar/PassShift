import { CHECKPOINTS, GRID_LAPSE_NOTE } from "@passshift/shared";
import { limits, portalSnowThresholds, twoWheelLimits } from "@passshift/shared/decision";
import type { VehicleProfile } from "@passshift/shared/traveler";

const FREEZE_VIEW_HEIGHT = 280;
const FREEZE_TOP = 36;
const FREEZE_BASE = 250;
const FREEZE_MIN_ALT = CHECKPOINTS[0]!.elevation;
const FREEZE_MAX_ALT = CHECKPOINTS.at(-1)!.elevation;
const WHIPSAW_MIN_SWING_CM = 2;
const WHIPSAW_MAX_NET_CM = 1;

export interface FreezingLevel {
  kind: "level" | "above" | "below";
  altitudeM: number | null;
  y: number;
  yPercent: number;
  label: string;
}

// Linear freezing-level interpolation over the five ordered checkpoints.
export function freezingLevel(checkpoints: readonly { tempC: number }[]): FreezingLevel {
  const points = checkpoints.map((point, index) => ({
    tempC: point.tempC,
    elevation: CHECKPOINTS[index]?.elevation ?? FREEZE_MIN_ALT + index * ((FREEZE_MAX_ALT - FREEZE_MIN_ALT) / 4)
  }));
  const pin = (kind: "above" | "below", y: number, label: string): FreezingLevel => ({
    kind, altitudeM: null, y, yPercent: Number((y / FREEZE_VIEW_HEIGHT * 100).toFixed(2)), label
  });
  if (!points.length || points.every(point => point.tempC > 0))
    return pin("above", FREEZE_TOP, "All checkpoints >0°C");
  if (points.every(point => point.tempC <= 0))
    return pin("below", FREEZE_BASE, "Sub-zero corridor");
  let altitude = points[0]!.elevation;
  let found = false;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (a.tempC > 0 && b.tempC <= 0) {
      altitude = a.elevation + (0 - a.tempC) / (b.tempC - a.tempC) * (b.elevation - a.elevation);
      found = true;
      break;
    }
  }
  // A cold-air inversion can put sub-zero air near the valley and warmer air higher up.
  if (!found) {
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i]!;
      const b = points[i + 1]!;
      if ((a.tempC > 0) !== (b.tempC > 0)) {
        altitude = a.elevation + (0 - a.tempC) / (b.tempC - a.tempC) * (b.elevation - a.elevation);
        break;
      }
    }
  }
  const altitudeM = Math.round(altitude / 10) * 10;
  const y = Math.min(FREEZE_BASE, Math.max(FREEZE_TOP, 252 - (altitudeM - FREEZE_MIN_ALT) / (FREEZE_MAX_ALT - FREEZE_MIN_ALT) * 166));
  return {
    kind: "level", altitudeM, y: Number(y.toFixed(1)),
    yPercent: Number((y / FREEZE_VIEW_HEIGHT * 100).toFixed(2)),
    label: `0°C air · ~${altitudeM.toLocaleString("en-US")} m`
  };
}

export interface SnowGauge {
  value: number;
  caution: number;
  hold: number;
  scaleMax: number;
  valuePct: number;
  cautionPct: number;
  holdPct: number;
  margin: string;
  signal: "GO" | "CAUTION" | "HOLD";
  combinedSnowCm: number;
  combinedTempC: number;
  coldCautionC: number;
  coldSnowHold: boolean;
}

export function snowGauge(snowCm: number, vehicle: VehicleProfile, tempC?: number): SnowGauge {
  const { caution, hold } = portalSnowThresholds(vehicle);
  const combinedSnowCm = vehicle === "2WD" ? twoWheelLimits.combined : limits.combinedSnowCm;
  const combinedTempC = vehicle === "2WD" ? twoWheelLimits.cold : limits.combinedLowC;
  const coldCautionC = vehicle === "2WD" ? twoWheelLimits.low : limits.lowC;
  const value = Math.max(0, snowCm);
  const finiteTemp = tempC !== undefined && Number.isFinite(tempC) ? tempC : undefined;
  const coldSnowHold = finiteTemp !== undefined && value >= combinedSnowCm && finiteTemp <= combinedTempC;
  const coldCaution = finiteTemp !== undefined && finiteTemp <= coldCautionC;
  const scaleMax = Math.max(6, Math.ceil(Math.max(value, portalSnowThresholds("2WD").hold, portalSnowThresholds("4X4").hold)));
  const percent = (v: number) => Math.min(100, Math.max(0, v / scaleMax * 100));
  const activeHold = finiteTemp !== undefined && finiteTemp <= combinedTempC ? Math.min(hold, combinedSnowCm) : hold;
  const margin = value >= activeHold ? `${(value - activeHold).toFixed(2)} cm over HOLD`
    : value >= caution || coldCaution ? `${(activeHold - value).toFixed(2)} cm to HOLD`
    : `${(caution - value).toFixed(2)} cm to CAUTION`;
  return {
    value, caution, hold, scaleMax,
    valuePct: Number(percent(value).toFixed(2)),
    cautionPct: Number(percent(caution).toFixed(2)),
    holdPct: Number(percent(activeHold).toFixed(2)),
    margin,
    signal: value >= hold || coldSnowHold ? "HOLD" : value >= caution || coldCaution ? "CAUTION" : "GO",
    combinedSnowCm, combinedTempC, coldCautionC, coldSnowHold
  };
}

export type RevisionTrackState = "flat" | "flip" | "whipsaw" | "range";

export interface RevisionTrack {
  values: number[];
  domainMax: number;
  x: number[];
  deltas: number[];
  state: RevisionTrackState;
  signal: "GO" | "CAUTION" | "HOLD";
  net: number;
  swing: number;
}

export const REVISION_TRACK = { width: 98, height: 34, pad: 4, y: 17 } as const;

// Horizontal range track normalized to 0 → max(6 cm, row maximum).
export function revisionTrack(snow: readonly number[]): RevisionTrack {
  const values = snow.map(value => Math.max(0, value));
  const domainMax = Math.max(6, ...values);
  const x = values.map(value => Number((REVISION_TRACK.pad + (value / domainMax) * (REVISION_TRACK.width - REVISION_TRACK.pad * 2)).toFixed(2)));
  const deltas = values.slice(1).map((value, index) => Number((value - values[index]!).toFixed(2)));
  const swing = Number(deltas.reduce((total, delta) => total + Math.abs(delta), 0).toFixed(2));
  const net = Number(((values.at(-1) ?? 0) - (values[0] ?? 0)).toFixed(2));
  const whipsaw = values.length > 2 && swing >= WHIPSAW_MIN_SWING_CM && Math.abs(net) < WHIPSAW_MAX_NET_CM;
  const flat = swing < 0.005;
  const monotonic = deltas.every(delta => delta >= -0.000001) || deltas.every(delta => delta <= 0.000001);
  const state: RevisionTrackState = whipsaw ? "whipsaw" : flat ? "flat" : monotonic ? "flip" : "range";
  const signal: RevisionTrack["signal"] = state === "whipsaw" ? "CAUTION"
    : net >= 3 ? "HOLD" : net >= 1 ? "CAUTION" : "GO";
  return { values, domainMax, x, deltas, state, signal, net, swing };
}

export function dwellGap(outSlot: number, backSlot: number, destination: string) {
  if (backSlot <= outSlot) return undefined;
  const gapHours = (backSlot - outSlot - 1) * 3;
  return {
    gapHours,
    text: gapHours === 0 ? "Back-to-back · 0h gap" : `~${gapHours}h in ${destination}`,
    tone: gapHours === 0 ? "zero" as const : "stay" as const
  };
}

export function scriptClauses(script: string): string[] {
  return script.trim().split(/(?<=[.!?।॥,;:])\s+/).map(clause => clause.trim()).filter(Boolean);
}

export function activeClauseIndex(clauseLengths: readonly number[], progress: number): number {
  const total = clauseLengths.reduce((sum, length) => sum + length, 0);
  if (!total) return -1;
  let cumulative = 0;
  const cursor = Math.min(0.999999, Math.max(0, progress)) * total;
  for (let i = 0; i < clauseLengths.length; i++) {
    cumulative += clauseLengths[i]!;
    if (cursor < cumulative) return i;
  }
  return clauseLengths.length - 1;
}

export const CORRIDOR_SIGNAL_ZONES = [
  { name: "Manali", status: "4G/5G", tone: "good" },
  { name: "Solang", status: "Weak", tone: "fair" },
  { name: "Atal Tunnel", detail: "9.02 km", status: "No Signal", tone: "none" },
  { name: "Sissu", status: "Limited", tone: "fair" }
] as const;

export interface StepTimingLike {
  name: string;
  durationMs: number;
}

export interface WaterfallInput {
  steps: readonly string[];
  failures?: readonly string[];
  status?: string;
  output?: { status?: string } | null;
  stepTimings?: readonly StepTimingLike[];
}

export interface WaterfallSegment {
  id: string;
  label: string;
  durationMs: number;
  startMs: number;
  status: "passed" | "preserved" | "refused" | "pending" | "retry";
}

const STEP_ALIASES: Record<string, string> = { ArchiveSnapshotToS3: "ArchiveSnapshot" };
const FALLBACK_MS: Record<string, number> = {
  FetchForecast: 860, ArchiveSnapshot: 540, ComputeAndPublish: 1120, MarkStaleLKG: 420
};
const FIXTURE_RETRY_SEGMENTS = [
  ["FetchForecast #1 · 429", 860, "refused"],
  ["Backoff", 600, "retry"],
  ["#2 · 429", 760, "refused"],
  ["#3 · 429", 840, "refused"],
  ["MarkStaleLKG · PRESERVED", 420, "preserved"]
] as const;

export function normalizeStepName(name: string) {
  return STEP_ALIASES[name] ?? name;
}

export function executionWaterfall(execution: WaterfallInput, replay: boolean) {
  const steps = execution.steps.map(normalizeStepName).filter(name => name !== "Prepare");
  const failures = execution.failures ?? [];
  const rateLimits = failures.filter(error => error === "UpstreamRateLimitError").length;
  const timings = new Map(execution.stepTimings?.map(timing => [normalizeStepName(timing.name), timing.durationMs]));
  if (replay && rateLimits > 0 && steps.includes("MarkStaleLKG")) {
    let cursor = 0;
    const segments: WaterfallSegment[] = FIXTURE_RETRY_SEGMENTS.map(([label, durationMs, status], index) => {
      const segment = { id: "retry-" + index, label, durationMs, startMs: cursor, status };
      cursor += durationMs;
      return segment;
    });
    return { kind: "retry" as const, segments, totalMs: cursor };
  }
  const outputStatus = execution.output?.status;
  const denied = outputStatus === "REJECTED_OUT_OF_ORDER" || outputStatus === "REJECTED_CONCURRENT_HEAD";
  let cursor = 0;
  const segments: WaterfallSegment[] = steps.map((name, index) => {
    const durationMs = Math.max(1, Math.round(timings.get(name) ?? FALLBACK_MS[name] ?? 500));
    const last = index === steps.length - 1;
    const status: WaterfallSegment["status"] = name === "MarkStaleLKG" || outputStatus === "STALE_LKG" ? "preserved"
      : denied && last ? "refused" : execution.status === "RUNNING" && last ? "pending" : "passed";
    const segment = { id: index + "-" + name, label: name, durationMs, startMs: cursor, status };
    cursor += durationMs;
    return segment;
  });
  return { kind: "steps" as const, segments, totalMs: cursor };
}

export function elevationSummary(roadM: number, gridM: number) {
  const deltaM = Math.round(roadM - gridM);
  return {
    deltaM,
    label: deltaM === 0 ? "0 m offset · grid aligned"
      : deltaM > 0 ? `Δ +${deltaM} m higher than grid`
      : `Δ −${Math.abs(deltaM)} m lower than grid`,
    note: GRID_LAPSE_NOTE
  };
}
