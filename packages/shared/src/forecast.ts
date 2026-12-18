import { z } from "zod";
import { Snapshot, type Mode } from "./schema";

export const CHECKPOINTS = [
  { id: "manali", name: "Manali", lat: 32.2396, lon: 77.1887, elevation: 2050 },
  { id: "solang", name: "Solang Nallah", lat: 32.3167, lon: 77.1567, elevation: 2480 },
  { id: "south", name: "Atal Tunnel South Portal (Dhundi)", lat: 32.3622, lon: 77.1332, elevation: 3060 },
  { id: "north", name: "Atal Tunnel North Portal", lat: 32.4519, lon: 77.1636, elevation: 3071 },
  { id: "sissu", name: "Sissu", lat: 32.4785, lon: 77.1255, elevation: 3120 }
] as const;

export const REPLAY_DATE = "2026-12-10";
export const REPLAY_TIMES = [
  "2026-12-06T12:00:00Z", "2026-12-06T18:00:00Z", "2026-12-07T00:00:00Z"
] as const;
export const WHIPSAW_TIMES = [
  REPLAY_TIMES[2], "2026-12-08T00:00:00Z", "2026-12-09T00:00:00Z"
] as const;
export function replayTimes(mode: Mode) {
  return mode === "WHIPSAW" ? WHIPSAW_TIMES : REPLAY_TIMES;
}
export const RUN_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 330 * 60_000;
// Open-Meteo can report the requested downscaling elevation instead of native terrain.
export const GRID_LAPSE_NOTE = "Typical air-temperature lapse rate ~6.5°C / 1,000 m. Returned elevation can reflect downscaling.";

export function isoTime(ms: number): string {
  return new Date(ms).toISOString().replace(".000Z", "Z");
}

// Use a pinned initialization with a six-hour publication allowance, never the fetch timestamp.
export function liveRun(now: number): string {
  return isoTime(Math.floor(now / RUN_MS) * RUN_MS - RUN_MS);
}

// Use today for 18Z/00Z runs. From 06Z onward the first window predates initialization.
// Deterministic per run, including reruns near the UTC date boundary.
export function windowFor(mode: Mode, run: string): string {
  if (mode !== "LIVE") return REPLAY_DATE;
  return isoTime(Date.parse(run) + (run.slice(11,13) === "00" ? 0 : DAY_MS)).slice(0, 10);
}

export function crossingDates(firstDate: string) {
  const start = Date.parse(z.iso.date().parse(firstDate) + "T00:00:00Z");
  return [0, 1, 2].map(day => isoTime(start + day * DAY_MS).slice(0, 10));
}

export function istDate(now: number) {
  return isoTime(now + IST_OFFSET_MS).slice(0, 10);
}

export class MissingCrossingData extends Error {}

const values = z.array(z.number().nullable());
const location = z.object({
  latitude: z.number(), longitude: z.number(), elevation: z.number(), utc_offset_seconds: z.literal(0),
  hourly_units: z.object({
    time: z.literal("iso8601"), snowfall: z.literal("cm"),
    temperature_2m: z.literal("°C"), wind_gusts_10m: z.literal("km/h")
  }),
  hourly: z.object({
    time: z.array(z.string()), temperature_2m: values, snowfall: values, wind_gusts_10m: values
  })
});

// The grid centres returned by the model can differ from the requested coordinates.
// Use this for raw runs and for archived comparisons written before flags were stored.
export function withCheckpointFlags<T extends {
  id: string; tempC: number; grid: number[]; sharesGridWith?: "north_portal" | undefined;
}>(points: readonly T[]) {
  const north = points.find(p => p.id === "north");
  if (!north) throw new Error("Missing North Portal");
  return points.map(p => {
    const flagged = { ...p, blackIceRisk: p.tempC <= 0 };
    if (p.id === "sissu" && p.grid[0] === north.grid[0] && p.grid[1] === north.grid[1]) {
      flagged.sharesGridWith = "north_portal";
    } else {
      delete flagged.sharesGridWith;
    }
    return flagged;
  });
}

export function normalize(raw: unknown, mode: Mode, runTimeUtc: string,
  windowDate = windowFor(mode, runTimeUtc), slot = 0): Snapshot {
  const points = z.array(location).length(CHECKPOINTS.length).parse(raw);
  const offset = (Date.parse(windowDate + "T00:00:00Z") - Date.parse(runTimeUtc)) / 3_600_000;
  if (!Number.isInteger(offset) || Date.parse(runTimeUtc) % RUN_MS !== 0) {
    throw new Error("Invalid forecast cycle or window");
  }
  if (offset < 0) throw new MissingCrossingData("Window precedes forecast initialization");

  const checkpoints = CHECKPOINTS.map((site, i) => {
    const point = points[i]!;
    const h = point.hourly;
    if (Math.abs(point.latitude - site.lat) > 0.2 || Math.abs(point.longitude - site.lon) > 0.2 ||
        h.time[0] !== runTimeUtc.slice(0, 16)) {
      throw new Error("Forecast location or initialization mismatch: " + site.id);
    }
    if ([h.snowfall, h.temperature_2m, h.wind_gusts_10m].some(a => a.length !== h.time.length)) {
      throw new Error("Misaligned hourly series");
    }
    // Snowfall is a preceding-hour amount. Pair each amount with its end-hour air and wind.
    const hours = [1, 2, 3].map(hour => {
      const end = slot * 3 + hour;
      const index = offset + end;
      if (h.time[index] !== windowDate + "T" + String(end).padStart(2, "0") + ":00" ||
          h.snowfall[index] === null || h.temperature_2m[index] === null || h.wind_gusts_10m[index] === null) {
        throw new MissingCrossingData("Missing crossing hour");
      }
      return {
        snow: z.number().nonnegative().parse(h.snowfall[index]),
        air: z.number().parse(h.temperature_2m[index]),
        gust: z.number().nonnegative().parse(h.wind_gusts_10m[index])
      };
    });
    return {
      id: site.id,
      grid: [point.latitude, point.longitude],
      modelGrid: {
        latitude: point.latitude, longitude: point.longitude, elevationM: point.elevation,
        roadMinusGridM: site.elevation - point.elevation,
        sharedWith: CHECKPOINTS.filter((_, j) => i !== j && points[j]!.latitude === point.latitude &&
          points[j]!.longitude === point.longitude).map(site => site.id)
      },
      hours,
      snowfallCm: Number(hours.reduce((s, h) => s + h.snow, 0).toFixed(2)),
      tempC: Math.min(...hours.map(h => h.air)),
      gustKmh: Math.max(...hours.map(h => h.gust))
    };
  });
  return Snapshot.parse({ mode, runTimeUtc, windowDate, slot, checkpoints: withCheckpointFlags(checkpoints) });
}
