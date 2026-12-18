import { CHECKPOINTS, normalize, RunTime, windowFor, windows } from "@passshift/shared";

export class UpstreamRateLimitError extends Error { override name = "UpstreamRateLimitError"; }
export class UpstreamTimeoutError extends Error { override name = "UpstreamTimeoutError"; }
export class UpstreamServerError extends Error { override name = "UpstreamServerError"; }
export class UpstreamNetworkError extends Error { override name = "UpstreamNetworkError"; }
export class InvalidForecastError extends Error { override name = "InvalidForecastError"; }

export function forecastUrl(time: string): URL {
  const url = new URL("https://single-runs-api.open-meteo.com/v1/forecast");
  const params = {
    latitude: CHECKPOINTS.map(c => c.lat).join(","),
    longitude: CHECKPOINTS.map(c => c.lon).join(","),
    elevation: CHECKPOINTS.map(c => c.elevation).join(","),
    models: "ecmwf_ifs",
    hourly: "temperature_2m,snowfall,wind_gusts_10m",
    timezone: "UTC",
    run: RunTime.parse(time).slice(0, 16)
  };
  url.search = new URLSearchParams(params).toString();
  return url;
}

export async function fetchOpenMeteo(time: string, request: typeof fetch = fetch,
  targetDay = windowFor("LIVE", time)): Promise<unknown> {
  const url = forecastUrl(time);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await request(url, { signal: controller.signal });
    if (response.status === 429) throw new UpstreamRateLimitError("Open-Meteo rate limit");
    if (response.status >= 500) throw new UpstreamServerError("Open-Meteo " + response.status);
    if (!response.ok) throw new InvalidForecastError("Open-Meteo " + response.status);
    const raw: unknown = await response.json();
    try {
      windows.forEach((_, slot) => normalize(raw, "LIVE", time, targetDay, slot));
    } catch {
      throw new InvalidForecastError("Incomplete frame, unknown unit or wrong cycle");
    }
    return raw;
  } catch (e) {
    if (controller.signal.aborted) throw new UpstreamTimeoutError("Open-Meteo exceeded 8 seconds");
    if (e instanceof SyntaxError) throw new InvalidForecastError("Invalid upstream JSON");
    if (e instanceof TypeError) throw new UpstreamNetworkError("Open-Meteo unreachable");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
