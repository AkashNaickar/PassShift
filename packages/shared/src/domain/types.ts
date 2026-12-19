import type { CorridorCheckpointId } from "./constants";

/** One hourly forecast reading for one corridor checkpoint. Offsets are hours from hour 0. */
export interface HourlyCorridorPoint {
  checkpointId: CorridorCheckpointId;
  hourOffset: number;
  timeIso: string;
  /** Forecast snowfall rate for this hour in cm/hr. */
  snowCmPerHr: number;
  tempC: number;
  windKmh: number;
  humidityPct: number;
  dewPointSpreadC: number;
  recentSnow24hCm: number;
  visibilityM: number;
  /** Three provider estimates (cm/hr or cm) used only for deterministic agreement scoring. */
  providerSnowCm: readonly number[];
}

export interface CorridorAdvisory {
  level: "NONE" | "AMBER" | "RED";
  title: string;
  detail: string;
}

export interface HourlyCorridorForecast {
  id: string;
  label: string;
  /** Deterministic crossing date YYYY-MM-DD. */
  date: string;
  /** UTC ISO instant for hourOffset 0. */
  baseTimeIso: string;
  hours: HourlyCorridorPoint[];
  advisory?: CorridorAdvisory;
  simulated?: boolean;
}
