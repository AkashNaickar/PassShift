import type { CorridorDiff } from "./diff";
import type { Signal } from "./schema";
import { matchedTwoWheelRule, twoWheelLimits } from "./decision";

export type VehicleProfile = "2WD" | "4X4";
export { twoWheelLimits } from "./decision";

type Base = Pick<CorridorDiff, "metrics" | "signal" | "reason" | "verdictText">;
type Verdict = { signal: Signal; reason: string; verdictText: string; adjusted: boolean };

// These are planning thresholds only. No input identifies actual police restrictions.
export function evaluateCorridorForVehicle(base: Base, vehicleProfile: VehicleProfile): Verdict {
  const { signal, reason, verdictText, metrics } = base;
  const standard = { signal, reason, verdictText, adjusted: false };
  if (vehicleProfile === "4X4" || signal === "HOLD") return standard;

  const snow = metrics.maxPortalSnowfallCm;
  const low = metrics.minPortalTempC;
  const snowText = snow.toFixed(2) + " cm portal snow";
  const temperature = low.toFixed(1) + "°C portal low";
  const rule = twoWheelLimits;
  const match = matchedTwoWheelRule(metrics);
  if (!match || (match.signal === "CAUTION" && signal !== "GO")) return standard;

  const evidence = match.code === "2WD_HEAVY_SNOW" ? snowText + " (≥ " + rule.heavy + " cm)" :
    match.code === "2WD_COLD_SNOW" ? snowText + " (≥ " + rule.combined + " cm) and " + temperature + " (≤ " + rule.cold + "°C)" :
    match.code === "2WD_SNOW" ? snowText + " (≥ " + rule.snow + " cm)" : temperature + " (≤ " + rule.low + "°C)";
  return {
    signal: match.signal,
    reason: match.reason,
    adjusted: true,
    verdictText: evidence + ". 2WD planning threshold reached. Check local restrictions."
  };
}

const day = new Intl.DateTimeFormat("en-GB", { timeZone:"Asia/Kolkata", day:"numeric", month:"short" });
const clock = new Intl.DateTimeFormat("en-US", {
  timeZone:"Asia/Kolkata", hour:"numeric", minute:"2-digit", hour12:true
});

export function formatRunIST(runTimeUtc: string) {
  const date = new Date(runTimeUtc);
  return {
    date: day.format(date),
    time: clock.format(date).replace(/\s+/g, " "),
    utc: date.toISOString().slice(11,13) + "Z UTC"
  };
}

export function formatFreshness(publishedAtUtc: string, now: number, label: "Updated" | "Published" = "Updated") {
  const minutes = Math.floor((now - Date.parse(publishedAtUtc)) / 60000);
  if (!Number.isFinite(minutes) || minutes < 0) return "Update time unavailable";
  if (minutes === 0) return label + " just now";
  const hours = Math.floor(minutes / 60);
  const age = hours >= 24 ? Math.floor(hours / 24) + "d" :
    hours ? hours + "h" + (minutes % 60 ? " " + minutes % 60 + "m" : "") : minutes + "m";
  return label + " " + age + " ago";
}
