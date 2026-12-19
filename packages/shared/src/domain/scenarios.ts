import { CORRIDOR_CHECKPOINTS, type CorridorCheckpointId } from "./constants";
import type { CorridorAdvisory, HourlyCorridorForecast, HourlyCorridorPoint } from "./types";

export const SCENARIO_IDS = [
  "BLUEBIRD_CLEAR", "FORECAST_WHIPSAW", "ATAL_TUNNEL_BLIZZARD", "BLACK_ICE_MORNING", "NORTH_SOUTH_SPLIT"
] as const;
export type ScenarioId = typeof SCENARIO_IDS[number];

export const SCENARIO_BASE_ISO = "2026-12-21T00:00:00.000Z"; // 05:30 IST — start of the 36h window
export const SCENARIO_DATE = "2026-12-21";
export const TREND_LOOKBACK_HOURS = 48;
export const TREND_FORWARD_HOURS = 36;
export const SIMULATOR_HORIZON_HOURS = 48;
const MIN_OFFSET = -TREND_LOOKBACK_HOURS;
const MAX_OFFSET = SIMULATOR_HORIZON_HOURS;

interface SnowWindow { from: number; to: number; peakCmHr: number }

interface CheckpointScenarioCurve {
  checkpointId: CorridorCheckpointId;
  meanTempC: number;
  amplitudeC: number;
  snowWindows: readonly SnowWindow[];
  windBaseKmh: number;
  windStormKmh: number;
  humidityPct: number;
  dewPointSpreadC: number;
  visibilityBaseM: number;
  visibilityMinM: number;
  provider: "AGREE" | "DIVERGENT" | "WHIPSAW";
}

interface ScenarioSpec {
  id: ScenarioId;
  label: string;
  description: string;
  advisory: CorridorAdvisory;
  focusHourOffset: number;
  checkpoints: readonly CheckpointScenarioCurve[];
}

const shared = (snowWindows: readonly SnowWindow[], overrides: Partial<CheckpointScenarioCurve>) =>
  ({ snowWindows, ...overrides }) as CheckpointScenarioCurve;

function curves(common: Pick<CheckpointScenarioCurve, "humidityPct" | "dewPointSpreadC" | "visibilityBaseM" |
  "visibilityMinM" | "provider" | "windBaseKmh" | "windStormKmh" | "amplitudeC">,
  byCheckpoint: Record<CorridorCheckpointId, { meanTempC: number; snowWindows?: readonly SnowWindow[] }>) {
  return CORRIDOR_CHECKPOINTS.map(point => shared(byCheckpoint[point.id].snowWindows ?? [], {
    ...common, checkpointId: point.id, meanTempC: byCheckpoint[point.id].meanTempC
  }));
}

const SCENARIO_SPECS: Record<ScenarioId, ScenarioSpec> = {
  BLUEBIRD_CLEAR: {
    id: "BLUEBIRD_CLEAR",
    label: "Bluebird Clear",
    description: "Archived clear winter baseline: dry road, high visibility and light winds across all six checkpoints.",
    advisory: { level: "NONE", title: "Clear winter baseline", detail: "No active weather trigger. Still confirm local road access." },
    focusHourOffset: 8,
    checkpoints: curves({
      humidityPct: 42, dewPointSpreadC: 12, visibilityBaseM: 24000, visibilityMinM: 18000,
      provider: "AGREE", windBaseKmh: 11, windStormKmh: 5, amplitudeC: 5.5
    }, {
      manali: { meanTempC: 6 }, solang: { meanTempC: 4 }, dhundi: { meanTempC: 1.5 },
      south_portal: { meanTempC: 0.5 }, north_portal: { meanTempC: -0.5 }, sissu: { meanTempC: -1.5 }
    })
  },
  FORECAST_WHIPSAW: {
    id: "FORECAST_WHIPSAW",
    label: "Forecast Whipsaw",
    description: "Clear morning lull, then a fast-moving portal storm with wildly disagreeing provider runs.",
    advisory: {
      level: "AMBER", title: "Provider whipsaw + afternoon portal burst",
      detail: "Morning outbound windows look manageable; snowfall and whiteout build at South/North Portal by afternoon. Providers flip between runs."
    },
    focusHourOffset: 12,
    checkpoints: curves({
      humidityPct: 62, dewPointSpreadC: 4, visibilityBaseM: 14000, visibilityMinM: 40,
      provider: "WHIPSAW", windBaseKmh: 20, windStormKmh: 24, amplitudeC: 5
    }, {
      manali: { meanTempC: 4, snowWindows: [{ from: 11, to: 18, peakCmHr: 0.5 }] },
      solang: { meanTempC: 2, snowWindows: [{ from: 10, to: 20, peakCmHr: 0.9 }] },
      dhundi: { meanTempC: -0.5, snowWindows: [{ from: 9, to: 21, peakCmHr: 1.5 }] },
      south_portal: { meanTempC: -1.5, snowWindows: [{ from: 8, to: 23, peakCmHr: 3.4 }] },
      north_portal: { meanTempC: -2, snowWindows: [{ from: 8, to: 24, peakCmHr: 3.1 }] },
      sissu: { meanTempC: -2.5, snowWindows: [{ from: 9, to: 24, peakCmHr: 2.7 }] }
    })
  },
  ATAL_TUNNEL_BLIZZARD: {
    id: "ATAL_TUNNEL_BLIZZARD",
    label: "Atal Tunnel Blizzard",
    description: "Extreme snowfall >28 cm at both portals, gale gusts and whiteout visibility. BRO/Police closure advisory.",
    advisory: {
      level: "RED", title: "BRO / Police closure advisory (simulated scenario)",
      detail: "Extreme snowfall >28 cm at the portals, whiteout visibility below 60 m and gale gusts. Do not enter the corridor."
    },
    focusHourOffset: 14,
    checkpoints: curves({
      humidityPct: 60, dewPointSpreadC: 5, visibilityBaseM: 10000, visibilityMinM: 35,
      provider: "AGREE", windBaseKmh: 22, windStormKmh: 34, amplitudeC: 3
    }, {
      manali: { meanTempC: 1, snowWindows: [{ from: 11, to: 28, peakCmHr: 1.4 }] },
      solang: { meanTempC: -1, snowWindows: [{ from: 10, to: 30, peakCmHr: 2.2 }] },
      dhundi: { meanTempC: -2.5, snowWindows: [{ from: 9, to: 32, peakCmHr: 3.0 }] },
      south_portal: { meanTempC: -3.5, snowWindows: [{ from: 8, to: 34, peakCmHr: 4.2 }] },
      north_portal: { meanTempC: -4.5, snowWindows: [{ from: 8, to: 35, peakCmHr: 4.4 }] },
      sissu: { meanTempC: -5, snowWindows: [{ from: 9, to: 34, peakCmHr: 4.0 }] }
    })
  },
  BLACK_ICE_MORNING: {
    id: "BLACK_ICE_MORNING",
    label: "Black Ice Morning",
    description: "0 cm active snow, −4°C overnight refreeze after afternoon melt. Mirror-slick black ice on shaded curves.",
    advisory: {
      level: "AMBER", title: "Black ice after overnight refreeze",
      detail: "0 cm active snow with sub-zero overnight refreeze and high humidity after afternoon melt. Black ice can be present even with dry-looking air."
    },
    focusHourOffset: 0,
    checkpoints: curves({
      humidityPct: 88, dewPointSpreadC: 1.4, visibilityBaseM: 5200, visibilityMinM: 3000,
      provider: "AGREE", windBaseKmh: 8, windStormKmh: 2, amplitudeC: 4.5
    }, {
      manali: { meanTempC: 0 }, solang: { meanTempC: -1 }, dhundi: { meanTempC: -2 },
      south_portal: { meanTempC: -2.5 }, north_portal: { meanTempC: -3 }, sissu: { meanTempC: -3 }
    })
  },
  NORTH_SOUTH_SPLIT: {
    id: "NORTH_SOUTH_SPLIT",
    label: "North/South Split",
    description: "Dry, clear Manali & Solang; heavy whiteout immediately exiting North Portal into Sissu.",
    advisory: {
      level: "RED", title: "North/South split — whiteout beyond North Portal",
      detail: "Dry and clear on the Kullu side. Heavy snow and whiteout begin immediately beyond North Portal into Sissu."
    },
    focusHourOffset: 4,
    checkpoints: [
      shared([], { checkpointId: "manali", meanTempC: 5, amplitudeC: 5, windBaseKmh: 12, windStormKmh: 5,
        humidityPct: 45, dewPointSpreadC: 10, visibilityBaseM: 20000, visibilityMinM: 15000, provider: "AGREE" }),
      shared([], { checkpointId: "solang", meanTempC: 3, amplitudeC: 5, windBaseKmh: 15, windStormKmh: 6,
        humidityPct: 45, dewPointSpreadC: 10, visibilityBaseM: 18000, visibilityMinM: 13000, provider: "AGREE" }),
      shared([], { checkpointId: "dhundi", meanTempC: 1, amplitudeC: 4.5, windBaseKmh: 18, windStormKmh: 8,
        humidityPct: 48, dewPointSpreadC: 9, visibilityBaseM: 15000, visibilityMinM: 10000, provider: "AGREE" }),
      shared([], { checkpointId: "south_portal", meanTempC: 0.5, amplitudeC: 4.5, windBaseKmh: 20, windStormKmh: 8,
        humidityPct: 52, dewPointSpreadC: 8, visibilityBaseM: 12000, visibilityMinM: 8000, provider: "AGREE" }),
      shared([{ from: -24, to: 48, peakCmHr: 2.8 }], { checkpointId: "north_portal", meanTempC: -4, amplitudeC: 3,
        windBaseKmh: 30, windStormKmh: 22, humidityPct: 80, dewPointSpreadC: 1.2, visibilityBaseM: 7000,
        visibilityMinM: 40, provider: "WHIPSAW" }),
      shared([{ from: -24, to: 48, peakCmHr: 2.4 }], { checkpointId: "sissu", meanTempC: -4.5, amplitudeC: 3,
        windBaseKmh: 28, windStormKmh: 20, humidityPct: 82, dewPointSpreadC: 1.2, visibilityBaseM: 6500,
        visibilityMinM: 40, provider: "WHIPSAW" })
    ]
  }
};

export interface ScenarioSummary {
  id: ScenarioId;
  label: string;
  description: string;
  advisory: CorridorAdvisory;
  focusHourOffset: number;
}

export const SCENARIOS: ScenarioSummary[] = SCENARIO_IDS.map(id => {
  const spec = SCENARIO_SPECS[id];
  return { id, label: spec.label, description: spec.description, advisory: spec.advisory, focusHourOffset: spec.focusHourOffset };
});

function plateau(t: number, from: number, to: number) {
  if (t < from || t > to) return 0;
  const edge = Math.min(t - from, to - t);
  return edge >= 1 ? 1 : 0.6;
}

const round2 = (value: number) => Number(value.toFixed(2));

// Smooth asymmetric diurnal shape: trough at 05:30 IST, peak 14:30 IST (9h rise, 15h fall).
function diurnalShape(offset: number) {
  const istHour = ((offset + 5.5) % 24 + 24) % 24;
  const sinceTrough = ((istHour - 5.5) % 24 + 24) % 24;
  return sinceTrough <= 9
    ? -Math.cos(Math.PI * sinceTrough / 9)
    : Math.cos(Math.PI * (sinceTrough - 9) / 15);
}

// Slow, non-periodic synoptic drift (periods intentionally not multiples of 24h) so each day evolves.
function synopticOffsetC(offset: number) {
  return 0.97 * Math.cos(2 * Math.PI * offset / 47 - 0.09)
    + 0.09 * Math.cos(2 * Math.PI * offset / 18 + 2.09)
    + 0.24 * Math.cos(2 * Math.PI * offset / 97 + 5.77);
}

function snowRateAt(curve: CheckpointScenarioCurve, offset: number) {
  return round2(curve.snowWindows.reduce((total, window) =>
    total + window.peakCmHr * plateau(offset, window.from, window.to), 0));
}

// Builds 97 hourly points per checkpoint (−48h lookback … +48h simulator headroom).
function buildForecast(spec: ScenarioSpec): HourlyCorridorForecast {
  const hours: HourlyCorridorPoint[] = [];
  for (const curve of spec.checkpoints) {
    const rates = new Map<number, number>();
    for (let offset = MIN_OFFSET; offset <= MAX_OFFSET; offset++) rates.set(offset, snowRateAt(curve, offset));
    for (let offset = MIN_OFFSET; offset <= MAX_OFFSET; offset++) {
      const diurnal = diurnalShape(offset);
      const rate = rates.get(offset)!;
      let recentSnow = 0;
      for (let look = offset - 23; look <= offset; look++) {
        if (rates.has(look)) recentSnow += rates.get(look)!;
      }
      const stormCooling = 2.2 * Math.min(1, recentSnow / 5);
      const stormFactor = Math.min(1, rate / 1.5);
      const wind = round2(curve.windBaseKmh + curve.windStormKmh * stormFactor +
        2.2 * Math.sin((offset + curve.windBaseKmh) / 4));
      const visibility = Math.max(curve.visibilityMinM,
        Math.round(curve.visibilityBaseM * Math.exp(-rate * 1.05) - wind * 6));
      const providerSnowCm = curve.provider === "WHIPSAW"
        ? [rate, round2(rate + 2.4), round2(rate + 0.6)]
        : curve.provider === "DIVERGENT"
          ? [rate, rate, round2(rate + 1.8)]
          : [rate, rate, rate];
      hours.push({
        checkpointId: curve.checkpointId,
        hourOffset: offset,
        timeIso: new Date(Date.parse(SCENARIO_BASE_ISO) + offset * 3_600_000).toISOString(),
        snowCmPerHr: rate,
        tempC: round2(curve.meanTempC + curve.amplitudeC * diurnal + synopticOffsetC(offset) - stormCooling),
        windKmh: Math.max(0, wind),
        humidityPct: curve.humidityPct,
        dewPointSpreadC: curve.dewPointSpreadC,
        recentSnow24hCm: round2(recentSnow),
        visibilityM: visibility,
        providerSnowCm
      });
    }
  }
  return {
    id: spec.id, label: spec.label, date: SCENARIO_DATE, baseTimeIso: SCENARIO_BASE_ISO,
    hours, advisory: spec.advisory, simulated: true
  };
}

const cache = new Map<ScenarioId, HourlyCorridorForecast>();

export function getScenario(id: ScenarioId): HourlyCorridorForecast {
  let forecast = cache.get(id);
  if (!forecast) {
    forecast = buildForecast(SCENARIO_SPECS[id]);
    cache.set(id, forecast);
  }
  return forecast;
}

export function getScenarioSummary(id: ScenarioId): ScenarioSummary {
  return SCENARIOS.find(scenario => scenario.id === id)!;
}

export function pointsAtHour(forecast: HourlyCorridorForecast, hourOffset: number) {
  return CORRIDOR_CHECKPOINTS.map(checkpoint =>
    forecast.hours.find(point => point.checkpointId === checkpoint.id && point.hourOffset === hourOffset)!);
}
