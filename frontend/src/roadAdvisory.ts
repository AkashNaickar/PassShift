export type AdvisoryMode = "LIVE" | "REPLAY";
export type TouristAccess = "RESTRICTED" | "CONDITIONAL" | "UNVERIFIED";

export interface AdvisoryBulletin {
  title: string;
  url: string;
  date: string;
}

export interface HistoricalOrder {
  date: string;
  url: string;
  sha256: string;
  issued: string;
  verified: boolean;
}

export interface RoadAdvisory {
  access: "UNVERIFIED";
  source: string;
  checkedAt: string;
  latest: AdvisoryBulletin | null;
  order: HistoricalOrder | null;
}

export const HISTORICAL_CROSSING_DATE = "2026-12-10";
export const DDMA_ORDER_DATE = "2026-12-09";
export const DDMA_ORDER_URL =
  "https://cdn.s3waas.gov.in/s37647966b7343c29048673252e490f736/uploads/2026/12/17968090984914.pdf";
export const DDMA_ORDER_SHA256 = "d5b968fea2abee95d45aef80ac80e0090581ad9ee925fb0adcf49a8f3a45b9d4";
export const DDMA_SOURCE_URL = "https://hplahaulspiti.nic.in/";

const OFFICIAL_DOMAINS = ["gov.in", "nic.in"] as const;

export function isSafeOfficialUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return false;
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    return OFFICIAL_DOMAINS.some(domain => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isIsoTimestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));
}

function invalidError(): Error {
  return new Error("Invalid advisory response");
}

function parseLatest(value: unknown): AdvisoryBulletin | null {
  if (value === null) return null;
  if (!isRecord(value)) throw invalidError();
  const { title, url, date } = value;
  if (typeof title !== "string" || title.trim().length === 0) throw invalidError();
  if (typeof url !== "string" || !isSafeOfficialUrl(url)) throw invalidError();
  if (!isIsoDate(date)) throw invalidError();
  return { title: title.trim(), url, date };
}

function parseOrder(value: unknown): HistoricalOrder | null {
  if (value === null) return null;
  if (!isRecord(value)) throw invalidError();
  const { date, url, sha256, issued, verified } = value;
  if (!isIsoDate(date) || !isIsoDate(issued)) throw invalidError();
  if (typeof url !== "string" || !isSafeOfficialUrl(url)) throw invalidError();
  if (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(sha256)) throw invalidError();
  if (typeof verified !== "boolean") throw invalidError();
  return { date, url, sha256: sha256.toLowerCase(), issued, verified };
}

export function parseAdvisory(value: unknown): RoadAdvisory {
  if (!isRecord(value) || value.access !== "UNVERIFIED") throw invalidError();
  if (typeof value.source !== "string" || value.source.trim().length === 0) throw invalidError();
  if (!isIsoTimestamp(value.checkedAt)) throw invalidError();
  return {
    access: "UNVERIFIED",
    source: value.source.trim(),
    checkedAt: value.checkedAt,
    latest: parseLatest(value.latest),
    order: parseOrder(value.order)
  };
}

export async function readAdvisory(mode: AdvisoryMode, signal?: AbortSignal): Promise<RoadAdvisory> {
  if (mode !== "LIVE" && mode !== "REPLAY") throw new Error("Unsupported advisory mode");
  const base = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");
  const init: RequestInit = { headers: { accept: "application/json" } };
  if (signal) init.signal = signal;
  const response = await fetch(`${base}/v1/corridor?mode=${mode}&advisory=1`, init);
  if (!response.ok) throw new Error(`Advisory request failed (HTTP ${response.status})`);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw invalidError();
  }
  return parseAdvisory(body);
}

export function touristAccess(mode: string, date: string, vehicle: string): TouristAccess {
  if (mode !== "REPLAY" || date !== HISTORICAL_CROSSING_DATE) return "UNVERIFIED";
  const normalized = vehicle.trim().toUpperCase();
  if (normalized === "2WD") return "RESTRICTED";
  if (normalized === "4X4") return "CONDITIONAL";
  return "UNVERIFIED";
}
