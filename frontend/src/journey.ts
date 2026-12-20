import { names, revisionPath, shareText, signed, tripReturnTrap } from "@passshift/shared/driver";
import { displaySignalReason } from "@passshift/shared";
import { limits } from "@passshift/shared/decision";
import type { VehicleProfile } from "@passshift/shared/traveler";
import type { WindowDecision } from "./api";

export type Direction = "MANALI_TO_SISSU" | "SISSU_TO_MANALI";

export function journey(direction: Direction) {
  // Only reorder presentation indices. Forecast and map indices stay geographic.
  const order = names.map((_, i) => i);
  const reversed = direction === "SISSU_TO_MANALI";
  if (reversed) order.reverse();
  const start = order[0]!;
  const origin = names[start]!;
  const destination = names[order.at(-1)!]!;
  return { reversed, order, start, origin, destination,
    outbound: origin + " → " + destination, inbound: destination + " → " + origin };
}
export type Journey = ReturnType<typeof journey>;

export function surge(d: WindowDecision, trip: Journey) {
  const change = d.checkpoints[2]!.snowfallChangeCm;
  if (d.signal !== "HOLD" || change === null || change < 1) return;
  const count = d.comparisonRuns.length - 1;
  return trip.origin + " shows " + d.checkpoints[trip.start]!.snowfallCm.toFixed(2) +
    " cm. South Portal rose " + signed(change) + " cm over " + count + (count === 1 ? " revision." : " revisions.");
}

export function journeyBrief(d: WindowDecision, trip: Journey, vehicle: VehicleProfile) {
  const change = surge(d, trip);
  const verdictText = change ? change + " Pause travel plans and check official advisories." : d.verdictText;
  const lines = shareText({...d, verdictText}, false, vehicle).split("\n");
  if (!trip.reversed || lines.length === 1) return lines.join("\n");
  lines[0] = lines[0]!.replace("Manali → Sissu", trip.outbound);
  const first = lines.findIndex(line => /^Manali [\d.]+ cm/.test(line));
  if (first >= 0) {
    const rows = lines.slice(first, first + names.length);
    lines.splice(first, names.length, ...rows.reverse());
  }
  return lines.join("\n");
}

export function driverReason(d: WindowDecision) {
  const {minPortalTempC:low, maxSnowfallDeltaCm:rise, tempDeltaC:temp} = d.metrics;
  const reason = displaySignalReason(d);
  switch (reason) {
    case "SHIFTING":
    case "VOLATILE FLIP": return rise >= limits.riseCm ? signed(rise) + " cm jump" : Math.abs(temp).toFixed(1) + "°C shift";
    case "COLD AIR":
    case "SUB-ZERO": return low === 0 ? "Freezing air" : "Sub-zero air";
    case "COLD + SNOW": return "Cold and snow";
    case "HEAVY PORTAL SNOW": return "Heavy portal snow";
    case "PORTAL SNOW":
    case "SNOW ADVISORY": return "Portal snow";
    case "SINGLE RUN": return "First forecast";
    case "PRIOR SWING": return "Prior swing";
    case "STEADY": return "Steady forecast";
    default: return reason;
  }
}

export function stay(out: number, back: number, destination: string) {
  // Four consecutive three-hour windows, including both travel legs.
  const hours = (back - out - 1) * 3;
  return hours === 0 ? "No gap in " + destination : "~" + hours + " hrs in " + destination;
}

export function takeaway(out: WindowDecision, back: WindowDecision) {
  const trap = tripReturnTrap(out, back);
  const a = out.metrics, b = back.metrics;
  const low = b.minPortalTempC.toFixed(1) + "°C";
  if (out.signal === "HOLD")
    return { tone:"hold", text:"Outbound is on hold. Choose another departure before planning the return." };
  if (trap.warning) {
    const changes = [];
    if (b.maxPortalSnowfallCm > a.maxPortalSnowfallCm)
      changes.push("snow " + a.maxPortalSnowfallCm.toFixed(2) + " → " + b.maxPortalSnowfallCm.toFixed(2) + " cm");
    if (b.minPortalTempC < a.minPortalTempC)
      changes.push("low " + a.minPortalTempC.toFixed(1) + "°C → " + low);
    if (b.maxSnowfallDeltaCm > a.maxSnowfallDeltaCm)
      changes.push("snow revision " + signed(a.maxSnowfallDeltaCm) + " → " + signed(b.maxSnowfallDeltaCm) + " cm");
    return { tone:"trap", text:"Return trap · " + (changes.join(" · ") || driverReason(back)) + ". Reconsider the return window." };
  }
  if (b.minPortalTempC <= 0)
    return {tone:"caution", text:"Return portal low " + low + ". Check local access and allow extra time before dusk."};
  if (back.signal === "CAUTION" || out.signal === "CAUTION")
    return {tone:"caution", text:(back.signal === "CAUTION" ? "Return · " + driverReason(back) : "Outbound · " + driverReason(out)) +
      ". Recheck conditions before each crossing."};
  const count = out.comparisonRuns.length;
  const steady = revisionPath(out).total === 0 && revisionPath(back).total === 0;
  return {tone:"clear", text:(steady ? "Both legs look steady across " + count + " forecast runs." : "Both legs are GO in the latest forecast.") +
    (back.slot === 3 ? " Confirm the local return cutoff before departure." : " Confirm local advisories before departure.")};
}
