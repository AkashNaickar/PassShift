import {
  HazardReportInput, activeHazardReports, hazardReportFromInput,
  type HazardReport, type HazardReportInputType
} from "@passshift/shared";

const base = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
const localKey = "passshift.hazards.v1";

export type HazardFeedSource = HazardReport["source"];

export interface HazardFeedResult {
  reports: HazardReport[];
  offline: boolean;
  source: HazardFeedSource | undefined;
}

export interface HazardSubmitResult {
  report: HazardReport;
  offline: boolean;
  source: HazardFeedSource | undefined;
}

export class HazardSubmitError extends Error {
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "HazardSubmitError";
    this.status = status;
  }
}

function isHazardSource(value: unknown): value is HazardFeedSource {
  return value === "DYNAMODB" || value === "LOCAL_FIXTURE" || value === "LOCAL_REPLAY_FALLBACK";
}

function isNetworkFailure(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (typeof error !== "object" || error === null) return false;
  const name = "name" in error ? String((error as { name?: unknown }).name) : "";
  return name === "AbortError" || name === "TimeoutError";
}

async function serverErrorMessage(response: Response): Promise<string | undefined> {
  try {
    const data = await response.json() as { error?: unknown; message?: unknown };
    const message = typeof data.error === "string" ? data.error
      : typeof data.message === "string" ? data.message : undefined;
    return message?.trim() || undefined;
  } catch { return undefined; }
}

function submitErrorMessage(status: number, serverMessage: string | undefined): string {
  if (status === 429) return "Wait briefly before submitting another hazard report.";
  if (status === 503) return serverMessage || "Hazard reporting is temporarily disabled.";
  if (status === 400) return serverMessage || "Invalid hazard report.";
  return `Hazard report could not be submitted (HTTP ${status}). Try again.`;
}

function loadLocal(): HazardReport[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(localKey) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.flatMap(item => {
      if (!item || typeof item !== "object") return [];
      const candidate = item as Record<string, unknown>;
      const parsed = HazardReportInput.safeParse({
        checkpointId: candidate.checkpointId, hazardType: candidate.hazardType,
        ...(typeof candidate.note === "string" ? { note: candidate.note } : {})
      });
      if (!parsed.success || typeof candidate.id !== "string" || typeof candidate.reportedAtUtc !== "string" ||
        typeof candidate.expiresAt !== "string") return [];
      const base = {
        id: candidate.id, checkpointId: parsed.data.checkpointId, hazardType: parsed.data.hazardType,
        reportedAtUtc: candidate.reportedAtUtc, expiresAt: candidate.expiresAt,
        source: "LOCAL_REPLAY_FALLBACK" as const
      };
      return [parsed.data.note ? { ...base, note: parsed.data.note } : base];
    });
  } catch { return []; }
}

type HazardListener = (report: HazardReport) => void;
const listeners = new Set<HazardListener>();

export function subscribeHazardReports(listener: HazardListener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publishHazardReport(report: HazardReport) {
  for (const listener of listeners) listener(report);
}

function saveLocal(reports: HazardReport[]) {
  try { localStorage.setItem(localKey, JSON.stringify(reports.slice(-40))); } catch { /* storage optional */ }
}

function saveOfflineHazard(input: HazardReportInputType): HazardSubmitResult {
  // Offline/replay mode gracefully keeps the report in this browser; it is explicitly labelled LOCAL_REPLAY_FALLBACK.
  const local = activeHazardReports(loadLocal());
  const report = hazardReportFromInput(input, { id: crypto.randomUUID(), nowMs: Date.now(), source: "LOCAL_REPLAY_FALLBACK" });
  saveLocal([...local, report]);
  publishHazardReport(report);
  return { report, offline: true, source: "LOCAL_REPLAY_FALLBACK" };
}

export async function fetchHazardReports(): Promise<HazardFeedResult> {
  try {
    const response = await fetch(base + "/api/hazards", { signal: AbortSignal.timeout(5000), headers: { accept: "application/json" } });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json() as { reports?: unknown; source?: unknown };
    if (!Array.isArray(data.reports)) throw new Error("Invalid hazards response");
    const reports = activeHazardReports(data.reports as HazardReport[]);
    const source = isHazardSource(data.source) ? data.source
      : reports.find(report => isHazardSource(report.source))?.source;
    return { reports, offline: false, source };
  } catch {
    return { reports: activeHazardReports(loadLocal()), offline: true, source: "LOCAL_REPLAY_FALLBACK" };
  }
}

export async function submitHazardReport(input: HazardReportInputType): Promise<HazardSubmitResult> {
  const parsed = HazardReportInput.parse(input);
  let response: Response;
  try {
    response = await fetch(base + "/api/hazards", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parsed), signal: AbortSignal.timeout(7000)
    });
  } catch (error) {
    if (isNetworkFailure(error)) return saveOfflineHazard(parsed);
    throw error;
  }
  if (!response.ok) {
    const serverMessage = await serverErrorMessage(response);
    throw new HazardSubmitError(submitErrorMessage(response.status, serverMessage), response.status);
  }
  let data: { report?: unknown; source?: unknown };
  try {
    data = await response.json() as { report?: unknown; source?: unknown };
  } catch {
    throw new HazardSubmitError("Hazard report could not be confirmed (invalid server response). Try again.", response.status);
  }
  if (!data.report || typeof data.report !== "object") {
    throw new HazardSubmitError("Hazard report could not be confirmed (invalid server response). Try again.", response.status);
  }
  const incoming = data.report as Partial<HazardReport>;
  const apiSource = isHazardSource(data.source) ? data.source
    : isHazardSource(incoming.source) ? incoming.source : undefined;
  const report = { ...incoming, source: apiSource ?? "DYNAMODB" } as HazardReport;
  publishHazardReport(report);
  return { report, offline: false, source: apiSource };
}

export function groupHazardReports(reports: readonly HazardReport[]) {
  const groups = new Map<HazardReport["checkpointId"], HazardReport[]>();
  for (const report of reports) {
    const existing = groups.get(report.checkpointId);
    if (existing) existing.push(report);
    else groups.set(report.checkpointId, [report]);
  }
  return [...groups.entries()];
}

export { loadLocal as loadLocalHazards, saveLocal as saveLocalHazards };
