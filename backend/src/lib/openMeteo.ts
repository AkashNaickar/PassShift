import { CHECKPOINTS, crossingDates, normalize, RunTime, windowFor, windows } from "@passshift/shared";
import { createHash } from "node:crypto";
import { writeOnce } from "./s3";

export class UpstreamRateLimitError extends Error { override name = "UpstreamRateLimitError"; }
export class UpstreamTimeoutError extends Error { override name = "UpstreamTimeoutError"; }
export class UpstreamServerError extends Error { override name = "UpstreamServerError"; }
export class UpstreamNetworkError extends Error { override name = "UpstreamNetworkError"; }
export class InvalidForecastError extends Error {
  override name = "InvalidForecastError";
  constructor(message: string, readonly quarantineKey?: string) { super(message); }
}

export function validateForecast(raw: unknown, time: string, targetDay: string,
  firstDate?:string, archived = false) {
  windows.forEach((_, slot) => normalize(raw, "LIVE", time, targetDay, slot));
  const points = raw as {location_id?:unknown; hourly: {time:string[]; temperature_2m:(number|null)[];
    snowfall:(number|null)[]; wind_gusts_10m:(number|null)[]}}[];
  if (points.some(point => point.location_id !== undefined) &&
      points.some((point,i) => (i === 0 ? point.location_id ?? 0 : point.location_id) !== i))
    throw new Error("Unexpected checkpoint order");
  const expectedLength = points[0]!.hourly.time.length;
  let observedLength = expectedLength;
  const endIsPadding = (index:number) => points.every(({hourly}) =>
    [hourly.temperature_2m,hourly.snowfall,hourly.wind_gusts_10m].every(readings => readings[index] === null));
  // Archived responses keep their legacy padding behavior.
  while (observedLength > 0 && endIsPadding(observedLength - 1)) observedLength--;
  // Fresh responses may carry a contiguous synchronized all-null tail only after 73 complete hours.
  if (!archived && observedLength < 73) throw new Error("Inadequate forecast coverage");
  const start = Date.parse(time);
  for (const { hourly } of points) {
    if (hourly.time.length !== expectedLength ||
        hourly.time.some((stamp, i) => stamp !== new Date(start + i * 3600000).toISOString().slice(0,16)))
      throw new Error("Inconsistent checkpoint timestamps");
    for (const [variable,readings] of [
      ["temperature",hourly.temperature_2m], ["snowfall",hourly.snowfall], ["gust",hourly.wind_gusts_10m]
    ] as const) {
      // Initialization can lack preceding-hour accumulation and gust.
      if (readings.some((value,i) => i < observedLength &&
          !Number.isFinite(value) && !(variable !== "temperature" && i === 0 && value === null)))
        throw new Error("Non-finite checkpoint reading");
    }
    if ([...hourly.snowfall, ...hourly.wind_gusts_10m].some(value => value !== null && value < 0))
      throw new Error("Negative accumulation or wind gust");
  }
  if (firstDate) for (const date of crossingDates(firstDate)) {
    if (Date.parse(date + "T00:00:00Z") < start) continue;
    windows.forEach((_,slot) => normalize(raw,"LIVE",time,date,slot));
  }
}

export function forecastUrl(time: string): URL {
  const url = new URL("https://single-runs-api.open-meteo.com/v1/forecast");
  const params = {
    latitude: CHECKPOINTS.map(c => c.lat).join(","),
    longitude: CHECKPOINTS.map(c => c.lon).join(","),
    elevation: CHECKPOINTS.map(c => c.elevation).join(","),
    models: "ecmwf_ifs",
    forecast_days: "5",
    hourly: "temperature_2m,snowfall,wind_gusts_10m",
    timezone: "UTC",
    run: RunTime.parse(time).slice(0, 16)
  };
  url.search = new URLSearchParams(params).toString();
  return url;
}

export async function fetchOpenMeteo(time: string, request: typeof fetch = fetch,
  targetDay = windowFor("LIVE", time), quarantine?: { attemptedAt: string; executionArn: string; firstDate?:string }): Promise<unknown> {
  const url = forecastUrl(time);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18000);
  try {
    const response = await request(url, { signal: controller.signal });
    if (response.status === 429) throw new UpstreamRateLimitError("Open-Meteo rate limit");
    if (response.status >= 500) throw new UpstreamServerError("Open-Meteo " + response.status);
    if (!response.ok) throw new InvalidForecastError("Open-Meteo " + response.status);
    const body = await response.text();
    let raw: unknown;
    try {
      raw = JSON.parse(body) as unknown;
      validateForecast(raw, time, targetDay, quarantine?.firstDate);
    } catch {
      let key: string | undefined;
      if (quarantine) {
        const id = createHash("sha256").update(quarantine.executionArn + time + body).digest("hex");
        key = `quarantine/${quarantine.attemptedAt}-${id}.json`;
        await writeOnce(key, raw === undefined ? { malformedJson:body } : raw);
      }
      throw new InvalidForecastError(key ?? "Incomplete frame, unknown unit or wrong cycle", key);
    }
    return raw;
  } catch (e) {
    if (controller.signal.aborted) throw new UpstreamTimeoutError("Open-Meteo exceeded 18 seconds");
    if (e instanceof SyntaxError) throw new InvalidForecastError("Invalid upstream JSON");
    if (e instanceof TypeError) throw new UpstreamNetworkError("Open-Meteo unreachable");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
