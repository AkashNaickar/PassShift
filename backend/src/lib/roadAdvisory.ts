import { createHash } from "node:crypto";

export const ADVISORY_SOURCE = "https://hplahaulspiti.nic.in/travel-advisory/";

const OFFICIAL_ORIGIN = "https://hplahaulspiti.nic.in";
// Strict allowlist: only the daily road report notice path may be followed.
const OFFICIAL_NOTICE_PATHS = new Set(["/notice/daily-status-of-road-report/"]);
const OFFICIAL_NOTICE_URL = OFFICIAL_ORIGIN + "/notice/daily-status-of-road-report/";
const NOTICE_TITLES = new Set(["Daily Status of Road Report", "Daily Road Status Report"]);

const LIVE_TIMEOUT_MS = 5000;
const LIVE_CACHE_TTL_MS = 15 * 60 * 1000;
const ORDER_TIMEOUT_MS = 6000;

// Reviewed DDMA Lahaul & Spiti public safety consultation dated 9 Dec 2026.
// Paragraph 3: tourist traffic on the Koksar-Sissu-Atal Tunnel route from 9 Dec 16:00 IST
// through 11 Dec required 4x4 AND a valid advance hotel or homestay booking in Lahaul Valley,
// subject to road conditions and administration permission. Apply ONLY to historical tourist
// crossings on 10 Dec 2026. 2WD restricted, 4X4 conditional; never a clearance or total closure.
export const REVIEWED_ORDER = {
  date: "2026-12-10",
  url: "https://cdn.s3waas.gov.in/s37647966b7343c29048673252e490f736/uploads/2026/12/17968090984914.pdf",
  sha256: "d5b968fea2abee95d45aef80ac80e0090581ad9ee925fb0adcf49a8f3a45b9d4",
  issued: "2026-12-09"
} as const;

export type RoadNotice = { title: string; url: string; date: string };
export type RoadOrder = {
  date: typeof REVIEWED_ORDER.date;
  url: typeof REVIEWED_ORDER.url;
  sha256: typeof REVIEWED_ORDER.sha256;
  issued: typeof REVIEWED_ORDER.issued;
  verified: boolean;
};
export type RoadAdvisoryResponse = {
  access: "UNVERIFIED";
  source: typeof ADVISORY_SOURCE;
  checkedAt: string;
  latest: RoadNotice | null;
  order: RoadOrder | null;
};

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
};

function decodeEntities(value: string): string {
  return value
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&");
}

function attribute(attrs: string, name: string): string | null {
  const pattern = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + "`" + `]+))`, "i"
  );
  const match = pattern.exec(attrs);
  if (!match) return null;
  return decodeEntities(match[1] ?? match[2] ?? match[3] ?? "").trim();
}

function plainText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function isAllowedNoticeUrl(raw: string): boolean {
  if (raw !== OFFICIAL_NOTICE_URL) return false;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" &&
      url.hostname === "hplahaulspiti.nic.in" &&
      url.port === "" &&
      url.username === "" &&
      url.password === "" &&
      url.search === "" &&
      url.hash === "" &&
      OFFICIAL_NOTICE_PATHS.has(url.pathname);
  } catch {
    return false;
  }
}

function toIsoDate(day: number, month: number, year: number): string | null {
  if (year < 1 || month < 1 || month > 12 || day < 1) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
  if (day > days) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseLatestAdvisory(html: string): RoadNotice | null {
  const pattern = /<a\b([^>]*)>([\s\S]*?)<\/a>\s*<span\b([^>]*)>([\s\S]*?)<\/span>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html)) !== null) {
    const [, anchorAttrs = "", anchorBody = "", spanAttrs = "", spanBody = ""] = match;
    const href = attribute(anchorAttrs, "href");
    if (!href || !isAllowedNoticeUrl(href)) continue;

    const label = plainText(anchorBody);
    const titleAttr = attribute(anchorAttrs, "title");
    const title = NOTICE_TITLES.has(label) ? label
      : titleAttr && NOTICE_TITLES.has(titleAttr) ? titleAttr : null;
    if (!title) continue;

    const classes = attribute(spanAttrs, "class");
    if (!classes || !classes.split(/\s+/).includes("date")) continue;

    const dateMatch = /^(\d{1,2})\s+([A-Za-z]{3})\s*,?\s*(\d{4})$/.exec(plainText(spanBody));
    if (!dateMatch) continue;
    const month = MONTHS[dateMatch[2]!.toLowerCase()];
    if (!month) continue;
    const date = toIsoDate(Number(dateMatch[1]), month, Number(dateMatch[3]));
    if (!date) continue;

    // Always return the canonical allowlisted URL, never the raw attribute.
    return { title, url: OFFICIAL_NOTICE_URL, date };
  }
  return null;
}

let liveCache: { latest: RoadNotice | null; checkedAt: string; expiresAt: number } | null = null;

export function resetRoadAdvisoryCache(): void {
  liveCache = null;
}

async function readLiveLatest(nowMs: number): Promise<{ latest: RoadNotice | null; checkedAt: string }> {
  if (liveCache && nowMs < liveCache.expiresAt) {
    return { latest: liveCache.latest, checkedAt: liveCache.checkedAt };
  }
  const checkedAt = new Date(nowMs).toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIVE_TIMEOUT_MS);
  try {
    const response = await fetch(ADVISORY_SOURCE, { redirect: "error", signal: controller.signal });
    if (!response.ok) return { latest: null, checkedAt };
    const html = await response.text();
    const latest = parseLatestAdvisory(html);
    liveCache = { latest, checkedAt, expiresAt: nowMs + LIVE_CACHE_TTL_MS };
    return { latest, checkedAt };
  } catch {
    return { latest: null, checkedAt };
  } finally {
    clearTimeout(timer);
  }
}

async function verifyReviewedOrder(): Promise<RoadOrder> {
  let verified = false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ORDER_TIMEOUT_MS);
  try {
    const response = await fetch(REVIEWED_ORDER.url, { redirect: "error", signal: controller.signal });
    if (response.ok) {
      const bytes = Buffer.from(await response.arrayBuffer());
      const digest = createHash("sha256").update(bytes).digest("hex");
      verified = digest === REVIEWED_ORDER.sha256;
    }
  } catch {
    verified = false;
  } finally {
    clearTimeout(timer);
  }
  return { ...REVIEWED_ORDER, verified };
}

export async function roadAdvisory(mode: "LIVE" | "REPLAY"): Promise<RoadAdvisoryResponse> {
  const nowMs = Date.now();
  if (mode === "LIVE") {
    const { latest, checkedAt } = await readLiveLatest(nowMs);
    return { access: "UNVERIFIED", source: ADVISORY_SOURCE, checkedAt, latest, order: null };
  }
  const order = await verifyReviewedOrder();
  return {
    access: "UNVERIFIED",
    source: ADVISORY_SOURCE,
    checkedAt: new Date(nowMs).toISOString(),
    latest: null,
    order
  };
}
