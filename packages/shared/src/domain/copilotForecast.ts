import { CORRIDOR_ORDER, type CorridorCheckpointId } from "./constants";
import type { HourlyCorridorForecast, HourlyCorridorPoint } from "./types";

/**
 * Structural view of the published LIVE/REPLAY head consumed by Copilot.
 * Kept independent of backend DynamoDB types so the adapter can be shared with the frontend.
 */
export interface PublishedCopilotHour {
  snow: number;
  air: number;
  gust: number;
}

export interface PublishedCopilotReading {
  id: string;
  snowfallCm: number;
  tempC: number;
  gustKmh: number;
  blackIceRisk?: boolean;
  hours: readonly PublishedCopilotHour[];
}

export interface PublishedCopilotWindow {
  slot?: number;
  windowDate?: string;
  runTimeUtc?: string;
  isStale?: boolean;
  checkpoints: readonly PublishedCopilotReading[];
}

export interface PublishedCopilotHead {
  mode: string;
  runTimeUtc: string;
  windowDate: string;
  isStale?: boolean;
  windows: readonly PublishedCopilotWindow[];
}

/**
 * Deterministic defaults for fields the published live snapshot does not report.
 * Visibility is flagged unavailable on the ground truth so replies never present
 * the placeholder as a real measurement; it is kept below the caution threshold
 * but well above whiteout so the placeholder itself never changes the verdict.
 */
export const LIVE_DEFAULT_VISIBILITY_M = 2000;
export const LIVE_DEFAULT_HUMIDITY_PCT = 0;
export const LIVE_DEFAULT_DEW_POINT_SPREAD_C = 99;
/** When the snapshot reports blackIceRisk=true, guarantee the moisture precondition. */
export const LIVE_REPORTED_BLACK_ICE_HUMIDITY_PCT = 85;
export const LIVE_REPORTED_BLACK_ICE_DEW_POINT_SPREAD_C = 1.5;

export type CopilotForecastWithMetadata = HourlyCorridorForecast & { visibilityAvailable: boolean };

/** Live snapshots do not report visibility; any other forecast keeps the field. */
export function visibilityReported(forecast: HourlyCorridorForecast): boolean {
  return (forecast as { visibilityAvailable?: boolean }).visibilityAvailable !== false;
}

const CHECKPOINT_ID_ALIASES: Record<string, CorridorCheckpointId> = {
  manali: "manali",
  solang: "solang",
  dhundi: "dhundi",
  south: "south_portal",
  south_portal: "south_portal",
  north: "north_portal",
  north_portal: "north_portal",
  sissu: "sissu"
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function dateParts(date: string) {
  const [year, month, day] = date.split("-");
  return { year: year ?? "", monthIndex: Math.max(0, Number(month) - 1), day: Number(day) };
}

function formatDayMonthYear(date: string): string {
  const { year, monthIndex, day } = dateParts(date);
  if (!Number.isFinite(day) || MONTHS[monthIndex] === undefined) return date;
  return `${day} ${MONTHS[monthIndex]} ${year}`;
}

function formatMonthDay(date: string): string {
  const { monthIndex, day } = dateParts(date);
  if (!Number.isFinite(day) || MONTHS[monthIndex] === undefined) return date;
  return `${MONTHS[monthIndex]} ${day}`;
}

const round2 = (value: number) => Number(value.toFixed(2));

const CHECKPOINT_ORDER = new Map<CorridorCheckpointId, number>(
  CORRIDOR_ORDER.map((id, index) => [id, index] as const)
);

interface PointDraft {
  checkpointId: CorridorCheckpointId;
  hourOffset: number;
  timeIso: string;
  snowCmPerHr: number;
  tempC: number;
  windKmh: number;
  blackIceReported: boolean;
}

/**
 * Converts a published LIVE/REPLAY head (4 slots × 5 legacy checkpoint readings × 3 hours)
 * into the shared HourlyCorridorForecast shape used by the Copilot deterministic rules.
 * Mapping: south→south_portal, north→north_portal, all other ids unchanged; Dhundi is not
 * present in published heads and is therefore not invented. Provider spread is AGREE
 * because the published snapshot carries no provider estimates. Visibility is flagged
 * unavailable and never presented as a measurement in replies.
 */
export function copilotForecastFromHead(head: PublishedCopilotHead): HourlyCorridorForecast {
  const mode = String(head.mode || "LIVE").toUpperCase();
  const windowDate = head.windowDate;
  const drafts = new Map<string, PointDraft>();

  head.windows.forEach((window, index) => {
    const slot = Number.isInteger(window.slot) ? window.slot! : index;
    const date = window.windowDate ?? windowDate;
    const baseMs = Date.parse(`${date}T00:00:00Z`);
    window.checkpoints.forEach(reading => {
      const checkpointId = CHECKPOINT_ID_ALIASES[reading.id];
      if (!checkpointId) return;
      reading.hours.forEach((hour, hourIndex) => {
        const hourOffset = slot * 3 + hourIndex;
        const timeIso = new Date(baseMs + hourOffset * 3_600_000).toISOString();
        drafts.set(`${checkpointId}:${hourOffset}`, {
          checkpointId,
          hourOffset,
          timeIso,
          snowCmPerHr: hour.snow,
          tempC: hour.air,
          windKmh: hour.gust,
          blackIceReported: reading.blackIceRisk === true
        });
      });
    });
  });

  const snowByCheckpoint = new Map<CorridorCheckpointId, Map<number, number>>();
  for (const draft of drafts.values()) {
    let series = snowByCheckpoint.get(draft.checkpointId);
    if (!series) {
      series = new Map();
      snowByCheckpoint.set(draft.checkpointId, series);
    }
    series.set(draft.hourOffset, draft.snowCmPerHr);
  }

  const hours: HourlyCorridorPoint[] = [...drafts.values()].map(draft => {
    const series = snowByCheckpoint.get(draft.checkpointId)!;
    let recentSnow = 0;
    for (let look = draft.hourOffset - 23; look <= draft.hourOffset; look++) {
      recentSnow += series.get(look) ?? 0;
    }
    return {
      checkpointId: draft.checkpointId,
      hourOffset: draft.hourOffset,
      timeIso: draft.timeIso,
      snowCmPerHr: draft.snowCmPerHr,
      tempC: draft.tempC,
      windKmh: draft.windKmh,
      humidityPct: draft.blackIceReported
        ? LIVE_REPORTED_BLACK_ICE_HUMIDITY_PCT
        : LIVE_DEFAULT_HUMIDITY_PCT,
      dewPointSpreadC: draft.blackIceReported
        ? LIVE_REPORTED_BLACK_ICE_DEW_POINT_SPREAD_C
        : LIVE_DEFAULT_DEW_POINT_SPREAD_C,
      recentSnow24hCm: round2(recentSnow),
      visibilityM: LIVE_DEFAULT_VISIBILITY_M,
      // Published heads carry no provider estimates; identical values encode AGREE, never WHIPSAW.
      providerSnowCm: [draft.snowCmPerHr, draft.snowCmPerHr, draft.snowCmPerHr]
    };
  });

  hours.sort((a, b) => a.hourOffset - b.hourOffset ||
    (CHECKPOINT_ORDER.get(a.checkpointId) ?? 99) - (CHECKPOINT_ORDER.get(b.checkpointId) ?? 99));

  const id = `${mode}:${windowDate}`;
  const label = mode === "LIVE"
    ? `Live forecast · ${formatDayMonthYear(windowDate)}`
    : mode === "WHIPSAW"
      ? `${formatMonthDay(windowDate)} whipsaw replay`
      : `${formatMonthDay(windowDate)} replay`;

  const forecast: CopilotForecastWithMetadata = {
    id,
    label,
    date: windowDate,
    baseTimeIso: `${windowDate}T00:00:00Z`,
    hours,
    visibilityAvailable: false
  };
  return forecast;
}
