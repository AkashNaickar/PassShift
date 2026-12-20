import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DDMA_ORDER_URL, HISTORICAL_CROSSING_DATE, isSafeOfficialUrl, readAdvisory, touristAccess
} from "./roadAdvisory";
import { RoadDecision } from "./RoadStatus";

const validAdvisory = {
  access: "UNVERIFIED",
  source: "DDMA Lahaul & Spiti",
  checkedAt: "2026-12-20T09:30:00.000Z",
  latest: {
    title: "Winter traffic advisory",
    url: "https://hplahaulspiti.nic.in/road-status/",
    date: "2026-12-19"
  },
  order: {
    date: "2026-12-10",
    url: "https://cdn.s3waas.gov.in/s37647966b7343c29048673252e490f736/uploads/2026/12/17968090984914.pdf",
    sha256: "d5b968fea2abee95d45aef80ac80e0090581ad9ee925fb0adcf49a8f3a45b9d4",
    issued: "2026-12-09",
    verified: true
  }
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("readAdvisory", () => {
  it("requests the corridor advisory endpoint with the selected mode and signal", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "https://api.example.test/");
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
      async () => new Response(JSON.stringify(validAdvisory), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();

    const result = await readAdvisory("REPLAY", controller.signal);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.example.test/v1/corridor?mode=REPLAY&advisory=1");
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
    expect(result).toEqual(validAdvisory);
  });

  it("uses a relative URL when VITE_API_BASE_URL is unset and supports LIVE", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "");
    const fetchMock = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(
      async () => new Response(JSON.stringify({ ...validAdvisory, latest: null, order: null }), { status: 200 })
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await readAdvisory("LIVE");

    expect(fetchMock.mock.calls[0]?.[0]).toBe("/v1/corridor?mode=LIVE&advisory=1");
    expect(result.latest).toBeNull();
    expect(result.order).toBeNull();
  });

  it("rejects unsafe advisory URLs", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "");
    const unsafe = {
      ...validAdvisory,
      latest: { ...validAdvisory.latest, url: "javascript:alert(1)" }
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(unsafe), { status: 200 })));

    await expect(readAdvisory("LIVE")).rejects.toThrow("Invalid advisory response");
  });

  it("throws when the server does not return the advisory contract", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("missing", { status: 503 })));

    await expect(readAdvisory("LIVE")).rejects.toThrow("HTTP 503");
  });
});

describe("safe official URL allowlist", () => {
  it("allows only HTTPS government domains", () => {
    expect(isSafeOfficialUrl(DDMA_ORDER_URL)).toBe(true);
    expect(isSafeOfficialUrl("https://hplahaulspiti.nic.in/road-status/")).toBe(true);
    expect(isSafeOfficialUrl("http://hplahaulspiti.nic.in/road-status/")).toBe(false);
    expect(isSafeOfficialUrl("https://hplahaulspiti.nic.in.evil.example/")).toBe(false);
    expect(isSafeOfficialUrl("https://example.com/")).toBe(false);
    expect(isSafeOfficialUrl("javascript:alert(1)")).toBe(false);
  });
});

describe("touristAccess", () => {
  it("restricts 2WD tourist crossings only on the historical replay date", () => {
    expect(touristAccess("REPLAY", HISTORICAL_CROSSING_DATE, "2WD")).toBe("RESTRICTED");
    expect(touristAccess("LIVE", HISTORICAL_CROSSING_DATE, "2WD")).toBe("UNVERIFIED");
    expect(touristAccess("REPLAY", "2026-12-09", "2WD")).toBe("UNVERIFIED");
    expect(touristAccess("REPLAY", "2026-12-11", "2WD")).toBe("UNVERIFIED");
  });

  it("marks 4X4 as conditional only on the historical replay date", () => {
    expect(touristAccess("REPLAY", HISTORICAL_CROSSING_DATE, "4X4")).toBe("CONDITIONAL");
    expect(touristAccess("LIVE", HISTORICAL_CROSSING_DATE, "4X4")).toBe("UNVERIFIED");
    expect(touristAccess("REPLAY", "2026-12-11", "4X4")).toBe("UNVERIFIED");
    expect(touristAccess("REPLAY", "", "4X4")).toBe("UNVERIFIED");
  });

  it("never grants clearance for other vehicles or modes", () => {
    expect(touristAccess("REPLAY", HISTORICAL_CROSSING_DATE, "AWD")).toBe("UNVERIFIED");
    expect(touristAccess("REPLAY", HISTORICAL_CROSSING_DATE, "4WD")).toBe("UNVERIFIED");
    expect(touristAccess("", HISTORICAL_CROSSING_DATE, "2WD")).toBe("UNVERIFIED");
    expect(touristAccess("LIVE", "", "")).toBe("UNVERIFIED");
  });
});

describe("RoadDecision", () => {
  it("returns null unless the historical order applies", () => {
    expect(RoadDecision({ mode: "LIVE", date: HISTORICAL_CROSSING_DATE, vehicle: "2WD" })).toBeNull();
    expect(RoadDecision({ mode: "REPLAY", date: "2026-12-09", vehicle: "2WD" })).toBeNull();
    expect(RoadDecision({ mode: "REPLAY", date: HISTORICAL_CROSSING_DATE, vehicle: "AWD" })).toBeNull();
    expect(RoadDecision({ mode: "REPLAY", date: HISTORICAL_CROSSING_DATE, vehicle: "" })).toBeNull();
  });

  it("renders the compact restricted banner with rule and official source", () => {
    const html = renderToStaticMarkup(createElement(RoadDecision, {
      mode: "REPLAY", date: HISTORICAL_CROSSING_DATE, vehicle: "2WD"
    }));
    expect(html).toContain("Replay · 10 Dec 2026 · 2WD tourists barred");
    expect(html).toContain("Tourists needed a 4×4, a confirmed stay in Lahaul Valley and permission to travel.");
    expect(html).toContain("Historical notice · not permission");
    expect(html).toContain("Source: DDMA Lahaul &amp; Spiti public safety consultation dated 9 Dec 2026 · para 3");
    expect(html).toContain("Order paragraph 3");
    expect(html).toContain(DDMA_ORDER_URL);
  });

  it("renders the compact conditional banner for 4X4", () => {
    const html = renderToStaticMarkup(createElement(RoadDecision, {
      mode: "REPLAY", date: HISTORICAL_CROSSING_DATE, vehicle: "4X4"
    }));
    expect(html).toContain("Replay · 10 Dec 2026 · 4×4 access conditional");
    expect(html).toContain("Tourists needed a 4×4, a confirmed stay in Lahaul Valley and permission to travel.");
    expect(html).toContain("Historical notice · not permission");
    expect(html).toContain("Order paragraph 3");
    expect(html).toContain(DDMA_ORDER_URL);
  });
});
