import { randomUUID } from "node:crypto";
import { PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import {
  HAZARD_PARTITION, HAZARD_TTL_SECONDS, HazardReportInput, HazardCheckpointId, HAZARD_TYPES,
  activeHazardReports, hazardReportFromInput,
  type HazardReport
} from "@passshift/shared";
import { db, table } from "./dynamo";
import { emitMetric } from "./logger";
import { enforceCooldown } from "./cooldown";
import { killSwitchEnabled } from "./killSwitches";

function toReport(item: Record<string, unknown>): HazardReport | null {
  const checkpoint = HazardCheckpointId.safeParse(item.checkpointId);
  const hazard = HazardReportInput.shape.hazardType.safeParse(item.hazardType);
  if (!checkpoint.success || !hazard.success || typeof item.id !== "string" ||
    typeof item.reportedAtUtc !== "string" || typeof item.expiresAtIso !== "string") return null;
  const note = typeof item.note === "string" ? item.note.slice(0, 240) : undefined;
  return {
    id: item.id, checkpointId: checkpoint.data, hazardType: hazard.data,
    ...(note ? { note } : {}),
    reportedAtUtc: item.reportedAtUtc, expiresAt: item.expiresAtIso, source: "DYNAMODB"
  };
}

export async function createHazardReport(raw: unknown, options: { caller?: { sourceIp?: string }; nowMs?: number } = {}) {
  const parsed = HazardReportInput.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false as const, code: 400,
      error: "Invalid hazard report. Select a checkpoint, hazard type and optional note ≤240 characters."
    };
  }
  if (!(await killSwitchEnabled("ENABLE_HAZARD_WRITES"))) {
    return { ok: false as const, code: 503, error: "Hazard reporting is temporarily disabled." };
  }
  if (options.caller) {
    try { await enforceCooldown("HAZARD", options.caller.sourceIp, options.nowMs); }
    catch (error) {
      if (error instanceof Error && error.name === "CooldownError")
        return { ok: false as const, code: 429, error: "Wait briefly before submitting another hazard report." };
      throw error;
    }
  }
  const nowMs = options.nowMs ?? Date.now();
  const report = hazardReportFromInput(parsed.data, { id: randomUUID(), nowMs, source: "DYNAMODB" });
  const item = {
    PK: HAZARD_PARTITION, SK: `HAZARD#${report.reportedAtUtc}#${report.id}`,
    ...report, expiresAtIso: report.expiresAt,
    expiresAt: Math.floor(nowMs / 1000) + HAZARD_TTL_SECONDS
  };
  await db.send(new PutCommand({
    TableName: table(), Item: item,
    ConditionExpression: "attribute_not_exists(PK) AND attribute_not_exists(SK)"
  }));
  emitMetric("HazardReportSubmitted", 1, "Count", { checkpoint: parsed.data.checkpointId, hazardType: parsed.data.hazardType });
  return { ok: true as const, report, ttlSeconds: HAZARD_TTL_SECONDS };
}

export async function listHazardReports(nowMs = Date.now()) {
  const result = await db.send(new QueryCommand({
    TableName: table(),
    KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
    ExpressionAttributeValues: { ":pk": HAZARD_PARTITION, ":prefix": "HAZARD#" },
    ScanIndexForward: false, Limit: 40
  }));
  const reports = (result.Items ?? []).map(item => toReport(item as Record<string, unknown>))
    .filter((report): report is HazardReport => report !== null);
  return activeHazardReports(reports, nowMs).slice(0, 25);
}

// Expose the accepted enum for route validation without duplicating the literal list in Lambda.
export const hazardTypes = HAZARD_TYPES;
