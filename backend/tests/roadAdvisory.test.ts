import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { route } from "../src/handlers/api";
import {
  ADVISORY_SOURCE, REVIEWED_ORDER, parseLatestAdvisory, resetRoadAdvisoryCache
} from "../src/lib/roadAdvisory";

const NOTICE_URL = "https://hplahaulspiti.nic.in/notice/daily-status-of-road-report/";

const reportPage = (title: string, date: string, href = NOTICE_URL, spanClass = "date") =>
  `<div class="notice"><a href="${href}" target="_blank">${title}</a>\n<span class="${spanClass}">${date}</span></div>`;

const liveRequest = () => route("GET /v1/corridor", { mode: "LIVE", advisory: "1" }, "");
const replayRequest = () => route("GET /v1/corridor", { mode: "REPLAY", advisory: "1" }, "");
const bodyOf = (response: { body: string }) => JSON.parse(response.body) as Record<string, unknown>;

beforeEach(() => {
  resetRoadAdvisoryCache();
});

afterEach(() => {
  resetRoadAdvisoryCache();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("daily road report parsing", () => {
  it.each(["Daily Status of Road Report", "Daily Road Status Report"])(
    "parses %s into the canonical official notice", title => {
      expect(parseLatestAdvisory(reportPage(title, "19 Dec, 2026"))).toEqual({
        title, url: NOTICE_URL, date: "2026-12-19"
      });
    }
  );

  it.each([
    ["lookalike host", "https://hplahaulspiti.nic.in.evil.example/notice/daily-status-of-road-report/"],
    ["userinfo host", "https://hplahaulspiti.nic.in@evil.example/notice/daily-status-of-road-report/"],
    ["different site", "https://evil.example/notice/daily-status-of-road-report/"],
    ["different notice", "https://hplahaulspiti.nic.in/notice/other-notice/"],
    ["query suffix", NOTICE_URL + "?redirect=evil"],
    ["unsafe scheme", "http://hplahaulspiti.nic.in/notice/daily-status-of-road-report/"],
    ["relative path", "/notice/daily-status-of-road-report/"],
    ["script scheme", "javascript:alert(1)"]
  ])("rejects %s even with the official title and date", (_name, href) => {
    expect(parseLatestAdvisory(reportPage("Daily Status of Road Report", "19 Dec, 2026", href))).toBeNull();
  });

  it.each(["31 Feb, 2026", "29 Feb, 2025", "19 Smo, 2026", "2026-12-19", "19 Dec, 2026 extra"])(
    "rejects invalid date %s", date => {
      expect(parseLatestAdvisory(reportPage("Daily Status of Road Report", date))).toBeNull();
    }
  );

  it("requires the date span to be adjacent and the date class to match", () => {
    expect(parseLatestAdvisory(
      `<a href="${NOTICE_URL}">Daily Status of Road Report</a><div>interposed</div><span class="date">19 Dec, 2026</span>`
    )).toBeNull();
    expect(parseLatestAdvisory(reportPage("Daily Status of Road Report", "19 Dec, 2026", NOTICE_URL, "date-other"))).toBeNull();
  });

  it("skips a malicious decoy and keeps the valid official notice", () => {
    const html = reportPage("Daily Status of Road Report", "18 Dec, 2026", "https://evil.example/notice/") +
      reportPage("Daily Road Status Report", "19 Dec, 2026");
    expect(parseLatestAdvisory(html)).toEqual({
      title: "Daily Road Status Report", url: NOTICE_URL, date: "2026-12-19"
    });
  });
});

describe("GET /v1/corridor advisory=1", () => {
  it("returns UNVERIFIED LIVE advisory and serves warm cache for 15 minutes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-19T12:00:00.000Z"));
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(reportPage("Daily Status of Road Report", "19 Dec, 2026"), { status: 200 }))
      .mockResolvedValueOnce(new Response(reportPage("Daily Road Status Report", "20 Dec, 2026"), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const first = await liveRequest();
    expect(first.statusCode).toBe(200);
    expect(bodyOf(first)).toEqual({
      access: "UNVERIFIED",
      source: ADVISORY_SOURCE,
      checkedAt: "2026-12-19T12:00:00.000Z",
      latest: { title: "Daily Status of Road Report", url: NOTICE_URL, date: "2026-12-19" },
      order: null
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe(ADVISORY_SOURCE);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ redirect: "error" });
    expect(fetchMock.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);

    await vi.advanceTimersByTimeAsync(15 * 60 * 1000 - 1);
    const warm = await route("GET /v1/corridor", { mode: "LIVE", advisory: "1" }, "");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bodyOf(warm).latest).toEqual({ title: "Daily Status of Road Report", url: NOTICE_URL, date: "2026-12-19" });

    await vi.advanceTimersByTimeAsync(1);
    const refreshed = await route("GET /v1/corridor", { mode: "LIVE", advisory: "1" }, "");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodyOf(refreshed)).toMatchObject({
      checkedAt: "2026-12-19T12:15:00.000Z",
      latest: { title: "Daily Road Status Report", url: NOTICE_URL, date: "2026-12-20" }
    });
  });

  it.each([
    ["network failure", () => vi.fn().mockRejectedValue(new Error("offline"))],
    ["HTTP failure", () => vi.fn().mockResolvedValue(new Response("unavailable", { status: 503 }))],
    ["malicious-only page", () => vi.fn().mockResolvedValue(new Response(
      reportPage("Daily Status of Road Report", "19 Dec, 2026", "https://evil.example/notice/"), { status: 200 }))]
  ])("fails soft to latest null on %s", async (_name, makeFetch) => {
    vi.stubGlobal("fetch", makeFetch());
    const response = await liveRequest();
    expect(response.statusCode).toBe(200);
    expect(bodyOf(response)).toMatchObject({
      access: "UNVERIFIED", source: ADVISORY_SOURCE, latest: null, order: null
    });
    expect(bodyOf(response).checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it("aborts an unresponsive LIVE request at 5 seconds and fails soft", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-19T12:00:00.000Z"));
    const fetchMock = vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    }));
    vi.stubGlobal("fetch", fetchMock);

    const pending = liveRequest();
    await vi.advanceTimersByTimeAsync(5000);
    const response = await pending;
    expect(bodyOf(response)).toMatchObject({
      checkedAt: "2026-12-19T12:00:00.000Z", latest: null, order: null, access: "UNVERIFIED"
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns the reviewed REPLAY order with pinned metadata and verified false on a digest mismatch", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("not the reviewed PDF", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-19T13:00:00.000Z"));

    const response = await replayRequest();
    expect(response.statusCode).toBe(200);
    expect(bodyOf(response)).toEqual({
      access: "UNVERIFIED",
      source: ADVISORY_SOURCE,
      checkedAt: "2026-12-19T13:00:00.000Z",
      latest: null,
      order: {
        date: "2026-12-10",
        url: "https://cdn.s3waas.gov.in/s37647966b7343c29048673252e490f736/uploads/2026/12/17968090984914.pdf",
        sha256: "d5b968fea2abee95d45aef80ac80e0090581ad9ee925fb0adcf49a8f3a45b9d4",
        issued: "2026-12-09",
        verified: false
      }
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe(REVIEWED_ORDER.url);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ redirect: "error" });
  });

  it("keeps the pinned REPLAY link and metadata on network failure or timeout", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-19T13:00:00.000Z"));
    const fetchMock = vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    }));
    vi.stubGlobal("fetch", fetchMock);
    const pending = replayRequest();
    await vi.advanceTimersByTimeAsync(6000);
    const timedOut = await pending;
    expect(bodyOf(timedOut).order).toEqual({ ...REVIEWED_ORDER, verified: false });

    fetchMock.mockRejectedValueOnce(new Error("offline"));
    const offline = await replayRequest();
    expect(bodyOf(offline).order).toEqual({ ...REVIEWED_ORDER, verified: false });
  });

  it("rejects advisory requests for WHIPSAW and invalid queries before any fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await route("GET /v1/corridor", { mode: "WHIPSAW", advisory: "1" }, "")).statusCode).toBe(400);
    expect((await route("GET /v1/corridor", { mode: "BAD", advisory: "1" }, "")).statusCode).toBe(400);
    expect((await route("GET /v1/corridor", { mode: "LIVE", date: "2026-02-30", advisory: "1" }, "")).statusCode).toBe(400);
    expect((await route("GET /v1/corridor", { mode: "REPLAY", replayId: "not-a-replay", advisory: "1" }, "")).statusCode).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
