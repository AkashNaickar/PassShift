import { z } from "zod";

export const HAZARD_TYPES = [
  "BLACK_ICE", "HEAVY_SLUSH", "WHITEOUT", "TUNNEL_QUEUE_CLOSURE", "LANDSLIDE_ROCKFALL"
] as const;
export type HazardType = typeof HAZARD_TYPES[number];

export const HAZARD_TYPE_LABELS: Record<HazardType, string> = {
  BLACK_ICE: "Black Ice",
  HEAVY_SLUSH: "Heavy Slush",
  WHITEOUT: "Whiteout",
  TUNNEL_QUEUE_CLOSURE: "Tunnel Queue / Closure",
  LANDSLIDE_ROCKFALL: "Landslide / Rockfall"
};

export const HAZARD_TTL_SECONDS = 6 * 60 * 60;
export const HAZARD_PARTITION = "HAZARD#CORRIDOR";

export const HazardCheckpointId = z.enum([
  "manali", "solang", "dhundi", "south_portal", "north_portal", "sissu"
]);

export const HazardReportInput = z.strictObject({
  checkpointId: HazardCheckpointId,
  hazardType: z.enum(HAZARD_TYPES),
  note: z.string().trim().min(1).max(240).optional()
});
export type HazardReportInputType = z.infer<typeof HazardReportInput>;

export interface HazardReport {
  id: string;
  checkpointId: z.infer<typeof HazardCheckpointId>;
  hazardType: HazardType;
  note?: string;
  reportedAtUtc: string;
  expiresAt: string;
  source: "DYNAMODB" | "LOCAL_FIXTURE" | "LOCAL_REPLAY_FALLBACK";
}

export function hazardReportFromInput(input: HazardReportInputType,
  options: { id: string; nowMs: number; source: HazardReport["source"] }): HazardReport {
  const reportedAtUtc = new Date(options.nowMs).toISOString();
  const expiresAt = new Date(options.nowMs + HAZARD_TTL_SECONDS * 1000).toISOString();
  return {
    id: options.id,
    checkpointId: input.checkpointId,
    hazardType: input.hazardType,
    ...(input.note ? { note: input.note } : {}),
    reportedAtUtc,
    expiresAt,
    source: options.source
  };
}

export function activeHazardReports(reports: readonly HazardReport[], nowMs = Date.now()) {
  return reports.filter(report => Date.parse(report.expiresAt) > nowMs)
    .sort((a, b) => Date.parse(b.reportedAtUtc) - Date.parse(a.reportedAtUtc));
}
