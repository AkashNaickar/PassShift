import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");
const outDir = resolve(repoRoot, "audit-screens");
const url = (process.argv.find(arg => arg.startsWith("--url="))?.slice(6))
  ?? process.env.PASSHIFT_URL ?? "http://127.0.0.1:4317/";
const origin = new URL(url).origin;
const pdfPath = resolve(outDir, "passshift-ui-audit-v4.pdf");
const manifestPath = resolve(outDir, "manifest-v4.txt");
const tempManifestJson = resolve(outDir, ".pages-v4.json");

const chromePath = process.env.CHROME_PATH
  ?? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"]
    .find(path => existsSync(path));

async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {
    return await import(pathToFileURL(resolve(repoRoot, "node_modules/.cache/passshift/browser-mcp/node_modules/playwright/index.mjs")).href);
  }
}

const { chromium } = await loadPlaywright();

await mkdir(outDir, { recursive: true });
// Replace only the rejected v4 capture set; older v1/v2/v3/final deliverables stay untouched.
for (const file of await readdir(outDir)) {
  if (/^unified-.*\.png$/i.test(file) || /^v4-.*\.png$/i.test(file) || file === ".pages-v4.json") {
    await rm(resolve(outDir, file), { force: true });
  }
}

const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];
const httpErrors = [];
const pages = [];
let captureNumber = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitFor(page, predicate, label, timeout = 12000, arg = null) {
  try {
    await page.waitForFunction(predicate, arg, { timeout });
  } catch (error) {
    throw new Error(`Timed out waiting for ${label}: ${String(error.message).split("\n")[0]}`);
  }
}

const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"]
});

async function createSession(width, height, mobile = false) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    hasTouch: mobile,
    isMobile: mobile,
    reducedMotion: "reduce",
    timezoneId: "Asia/Kolkata",
    locale: "en-IN",
    acceptDownloads: true
  });
  const page = await context.newPage();
  const tracker = { inFlight: 0, lastActivity: Date.now() };
  page.on("request", () => { tracker.inFlight += 1; tracker.lastActivity = Date.now(); });
  page.on("requestfinished", () => { tracker.inFlight = Math.max(0, tracker.inFlight - 1); tracker.lastActivity = Date.now(); });
  page.on("requestfailed", request => {
    tracker.inFlight = Math.max(0, tracker.inFlight - 1);
    tracker.lastActivity = Date.now();
    const failure = request.failure()?.errorText ?? "";
    if (!/ERR_ABORTED/i.test(failure)) {
      failedRequests.push(`${request.method()} ${request.url()} (${failure || "request failed"})`);
    }
  });
  page.on("response", response => {
    if (response.status() >= 400) {
      httpErrors.push(`${response.status()} ${response.request().method()} ${response.url()}`);
    }
  });
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("pageerror", error => pageErrors.push(error.message));

  // Keep the audit local. The existing preview bundle may point its API base at
  // the AWS URL from frontend/.env.local; route those /api + /v1 calls to the
  // already-running local fixture server instead of touching AWS or rebuilding.
  await page.route("**/*", async route => {
    const request = route.request();
    const target = request.url();
    if (target.startsWith(origin + "/") || target === origin || target.startsWith("data:") || target.startsWith("blob:")) {
      return route.continue();
    }
    const parsed = new URL(target);
    if (parsed.pathname.startsWith("/api/") || parsed.pathname.startsWith("/v1/")) {
      if (request.method() === "OPTIONS") {
        return route.fulfill({
          status: 204,
          headers: {
            "access-control-allow-origin": "*",
            "access-control-allow-methods": "GET,POST,OPTIONS",
            "access-control-allow-headers": "content-type, accept"
          }
        });
      }
      try {
        const response = await route.fetch({ url: origin + parsed.pathname + parsed.search });
        return route.fulfill({
          response,
          headers: { ...response.headers(), "access-control-allow-origin": "*" }
        });
      } catch (error) {
        consoleErrors.push(`Local API proxy failed for ${target}: ${error.message}`);
        return route.abort("failed");
      }
    }
    consoleErrors.push("External request blocked: " + target);
    return route.abort("aborted");
  });

  return { context, page, tracker };
}

async function waitNetworkIdle(page, tracker, maxMs = 8000) {
  const started = Date.now();
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
  while (Date.now() - started < maxMs) {
    if (tracker.inFlight === 0 && Date.now() - tracker.lastActivity > 240) return;
    await page.waitForTimeout(80);
  }
}

async function waitSettled(page, tracker) {
  await waitNetworkIdle(page, tracker);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await page.waitForTimeout(340);
  let stuck = null;
  for (let attempt = 0; attempt < 12; attempt++) {
    stuck = await page.evaluate(() => {
      const selectors = '.placeholder, .healthLoading, [aria-busy="true"], [class*="skeleton"], [data-loading="true"]';
      const found = [...document.querySelectorAll(selectors)].find(element => {
        if (element.closest("[hidden]")) return false;
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
      });
      return found ? (found.textContent?.trim().slice(0, 90) || String(found.className) || "loading element") : null;
    });
    if (!stuck) break;
    await page.waitForTimeout(260);
  }
  if (stuck) throw new Error("Loading skeleton still visible: " + stuck);
  await page.waitForTimeout(80);
  await waitNetworkIdle(page, tracker);
}

async function documentOverflow(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    clientWidth: document.documentElement.clientWidth,
    overflow: document.documentElement.scrollWidth > window.innerWidth
  }));
}

async function inspectPng(path) {
  const buffer = await readFile(path);
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    sha256: createHash("sha256").update(buffer).digest("hex")
  };
}

async function capture(page, tracker, {
  viewportLabel, label, slug, mobile = false, fullPage = false, selector = null, verifyState
}) {
  const startConsole = consoleErrors.length;
  const startPageErrors = pageErrors.length;
  const startFailedRequests = failedRequests.length;
  const startHttpErrors = httpErrors.length;
  if (selector) {
    const target = page.locator(selector).first();
    await target.waitFor({ state: "visible", timeout: 12000 });
    await target.scrollIntoViewIfNeeded();
  } else {
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  await waitSettled(page, tracker);
  const overflow = await documentOverflow(page);
  const state = verifyState ? await verifyState(page) : null;
  captureNumber += 1;
  const number = String(captureNumber).padStart(2, "0");
  const file = `unified-${number}-${slug}.png`;
  const path = resolve(outDir, file);
  if (selector) {
    await page.locator(selector).first().screenshot({ path, animations: "disabled", caret: "hide" });
  } else {
    await page.screenshot({ path, fullPage, animations: "disabled", caret: "hide" });
  }
  const png = await inspectPng(path);
  const entry = {
    number,
    label: `${number} | ${viewportLabel} | ${label}`,
    file,
    path,
    width: png.width,
    height: png.height,
    sha256: png.sha256,
    fullPage,
    selector: selector ?? null,
    documentOverflow: overflow.overflow,
    documentScrollWidth: overflow.scrollWidth,
    documentInnerWidth: overflow.innerWidth,
    consoleErrors: consoleErrors.slice(startConsole),
    pageErrors: pageErrors.slice(startPageErrors),
    failedRequests: failedRequests.slice(startFailedRequests),
    httpErrors: httpErrors.slice(startHttpErrors),
    state
  };
  pages.push(entry);
  console.log(`${entry.label} -> ${file} (${png.width}x${png.height})`);
  return entry;
}

async function waitLiveReady(page) {
  await waitFor(page, () => {
    const crossing = document.querySelector("#crossing");
    if (!crossing) return false;
    if (document.querySelector(".windowStepper button[aria-haspopup]")?.disabled) return false;
    const verdict = crossing.getAttribute("data-verdict");
    return !!verdict && verdict !== "LOADING";
  }, "live forecast hero", 20000);
}

async function openNav(page, name) {
  await page.getByRole("navigation", { name: "Crossing tools" })
    .getByRole("button", { name, exact: true }).click();
}

async function selectBlizzard(page, tracker) {
  await page.locator(".modeTrigger").click();
  await page.getByRole("menu", { name: "Scenarios" }).waitFor({ timeout: 8000 });
  await page.locator('.modeMenu [data-scenario="ATAL_TUNNEL_BLIZZARD"]').click();
  await page.locator('.scenarioHero[data-scenario-id="ATAL_TUNNEL_BLIZZARD"]').waitFor({ timeout: 12000 });
  await page.locator(".modeMenu").waitFor({ state: "hidden", timeout: 5000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await waitSettled(page, tracker);
}

async function runViewport({ width, height, mobile }) {
  const viewportLabel = mobile ? "Mobile 390px" : "Desktop 1440px";
  const session = await createSession(width, height, mobile);
  const { page, tracker, context } = session;

  await page.goto(url, { waitUntil: "networkidle" });
  await waitLiveReady(page);
  await page.evaluate(() => window.scrollTo(0, 0));

  // 1 / 9 — Live hero.
  await capture(page, tracker, {
    viewportLabel,
    label: "Live Hero — Above the Fold",
    slug: "live-hero",
    mobile,
    verifyState: async page => {
      const state = await page.evaluate(() => {
        const hero = document.querySelector("#crossing");
        const rect = hero?.getBoundingClientRect();
        const mode = document.querySelector(".modeTrigger")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
        const signal = hero?.querySelector(".signal strong")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
        const day = document.querySelector(".datePills button[aria-pressed='true']")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
        return {
          mode,
          verdict: hero?.getAttribute("data-verdict") ?? "",
          signal,
          day,
          heroVisible: !!rect && rect.width > 200 && rect.height > 200,
          scenarioHeroCount: document.querySelectorAll(".scenarioHero").length,
          heroClass: hero?.className ?? ""
        };
      });
      assert(state.mode === "Live", `Live hero expected mode Live, got ${state.mode}`);
      assert(state.scenarioHeroCount === 0, "Live hero should not show a scenario hero");
      assert(state.heroVisible, "Live hero is not visible");
      assert(state.verdict && state.verdict !== "LOADING", `Live hero verdict not ready: ${state.verdict}`);
      assert(state.signal.length > 0, "Live hero verdict heading is empty");
      assert(state.day.includes("Dec"), `Live hero day strip missing: ${state.day}`);
      return state;
    }
  });

  // 2 / 10 — Simulated blizzard painted hero.
  await selectBlizzard(page, tracker);
  if (mobile) {
    // The 844px viewport clips the bottom of the mobile scenario map; use a taller
    // viewport at the same width so the full hero fits below the sticky header.
    await page.setViewportSize({ width, height: 1150 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitSettled(page, tracker);
  }
  try {
    await capture(page, tracker, {
      viewportLabel,
      label: "Atal Tunnel Blizzard — Simulated Painted Hero",
      slug: "blizzard-painted-hero",
      mobile,
      selector: ".scenarioHero",
      verifyState: async page => {
        const state = await page.evaluate(() => {
          const hero = document.querySelector(".scenarioHero");
          const scene = document.querySelector(".scenarioRange");
          const rect = hero?.getBoundingClientRect();
          const range = scene?.getBoundingClientRect();
          let stickyHeaderBottom = 0;
          for (const element of document.querySelectorAll("body *")) {
            const style = getComputedStyle(element);
            const headerLike = element.matches("header, [role='banner']");
            const stickyLike = style.position === "sticky" || style.position === "fixed";
            if (!headerLike && !stickyLike) continue;
            if (style.display === "none" || style.visibility === "hidden") continue;
            const box = element.getBoundingClientRect();
            if (box.width > 200 && box.height > 20 && box.height < 220 && box.top <= 1 && box.bottom > 0) {
              stickyHeaderBottom = Math.max(stickyHeaderBottom, box.bottom);
            }
          }
          return {
            scenarioId: hero?.getAttribute("data-scenario-id") ?? "",
            verdict: hero?.getAttribute("data-verdict") ?? "",
            scenarioLabel: hero?.querySelector(".scenarioMetaName")?.textContent?.trim() ?? "",
            scenarioMeta: hero?.querySelector(".scenarioMeta")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
            sourceStamp: document.querySelector(".sourceStamp")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
            replayBadges: hero?.querySelectorAll(".replayBadge").length ?? 0,
            name: hero?.querySelector(".scenarioMetaName")?.textContent?.trim() ?? "",
            hourStamp: hero?.querySelector(".scenarioHourStamp")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
            paintedSnow: scene?.getAttribute("data-snow") ?? "",
            paintedArt: !!scene?.querySelector("svg"),
            markers: hero?.querySelectorAll(".scenarioMarker").length ?? 0,
            heroVisible: !!rect && rect.width > 200 && rect.height > 300,
            rangeVisible: !!range && range.width > 200 && range.height > 120,
            heroTop: Math.round((rect?.top ?? -1) * 10) / 10,
            heroBottom: Math.round((rect?.bottom ?? -1) * 10) / 10,
            stickyHeaderBottom: Math.round(stickyHeaderBottom * 10) / 10,
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            scrollY: Math.round(window.scrollY)
          };
        });
        assert(state.scenarioId === "ATAL_TUNNEL_BLIZZARD", `Expected blizzard hero, got ${state.scenarioId}`);
        assert(state.name === "Atal Tunnel Blizzard", `Unexpected scenario name: ${state.name}`);
        assert(state.sourceStamp.includes("Simulated replay"), `Missing replay label: ${state.sourceStamp}`);
        assert(state.replayBadges === 0, `Duplicate replay badge inside scenario hero: ${state.replayBadges}`);
        assert(state.verdict === "CLOSED_LIKELY", `Expected blizzard CLOSED_LIKELY verdict, got ${state.verdict}`);
        assert(state.paintedSnow === "heavy", `Expected heavy painted snow, got ${state.paintedSnow}`);
        assert(state.paintedArt, "Painted ridge artwork missing");
        assert(state.markers === 6, `Expected 6 scenario markers, got ${state.markers}`);
        assert(state.heroVisible && state.rangeVisible, "Scenario hero or painted range not visible");
        if (mobile) {
          assert(state.innerWidth === 390 && state.innerHeight === 1150, `Mobile scenario hero viewport unexpected: ${state.innerWidth}x${state.innerHeight}`);
          assert(state.scrollY === 0, `Mobile scenario hero not at scroll top: scrollY=${state.scrollY}`);
          assert(state.heroTop >= state.stickyHeaderBottom && state.heroBottom <= state.innerHeight, `Mobile scenario hero not fully visible below sticky header: heroTop=${state.heroTop}, stickyHeaderBottom=${state.stickyHeaderBottom}, heroBottom=${state.heroBottom}, innerHeight=${state.innerHeight}`);
        }
        return state;
      }
    });
  } finally {
    if (mobile) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo(0, 0));
    }
  }

  // 3 / 11 — Scrolled risk table and trend.
  await capture(page, tracker, {
    viewportLabel,
    label: "Scrolled Risk Table + 48h/36h Trend",
    slug: "risk-table-trend",
    mobile,
    selector: ".scenarioOverview",
    verifyState: async page => {
      const state = await page.evaluate(() => {
        const overview = document.querySelector(".scenarioOverview");
        const rect = overview?.getBoundingClientRect();
        const chart = document.querySelector(".trendPanel .trendChart");
        const chartRect = chart?.getBoundingClientRect();
        const rows = [...document.querySelectorAll(".scenarioHourPanel .riskTable tr.riskRow[data-checkpoint]")];
        const selectedRow = document.querySelector(".scenarioHourPanel .riskTable tr.riskRow[data-selected='true']");
        return {
          scrubHour: document.querySelector(".scenarioHourReadout")?.getAttribute("data-scrub-hour") ?? "",
          hourReadout: document.querySelector(".scenarioHourReadout")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
          riskRows: rows.length,
          selectedRow: selectedRow?.getAttribute("data-checkpoint") ?? "",
          selectedTrend: document.querySelector(".trendCheckpoints button[aria-pressed='true']")?.textContent?.trim() ?? "",
          trendLabel: chart?.getAttribute("aria-label") ?? "",
          trendVisible: !!chartRect && chartRect.width > 250 && chartRect.height > 80,
          overviewVisible: !!rect && rect.width > 200 && rect.height > 400,
          scrolled: window.scrollY > 0
        };
      });
      assert(state.riskRows === 6, `Expected 6 risk rows, got ${state.riskRows}`);
      assert(state.selectedRow === "south_portal", `Expected South Portal risk row selected, got ${state.selectedRow}`);
      assert(state.selectedTrend === "South Portal", `Expected South Portal trend selected, got ${state.selectedTrend}`);
      assert(state.trendLabel.includes("South Portal"), `Trend chart does not name South Portal: ${state.trendLabel}`);
      assert(state.trendVisible && state.overviewVisible, "Risk table or trend chart not visible");
      assert(state.scrolled, "Overview section was not scrolled into view");
      return state;
    }
  });

  // 4 / 12 — Corridor Map including elevation profile.
  await openNav(page, "Trip & Map");
  const mapTool = page.locator(".localToolTabs").getByRole("button", { name: "Corridor Map", exact: true });
  await mapTool.waitFor({ state: "visible", timeout: 8000 });
  await mapTool.click();
  await page.locator(".corridorMapPanel").waitFor({ timeout: 10000 });
  await waitFor(page, () =>
    !(document.querySelector(".hazardPanel")?.textContent ?? "").includes("Loading recent reports"),
  "corridor hazard panel ready", 10000);
  await capture(page, tracker, {
    viewportLabel,
    label: "Corridor Map + Elevation Profile",
    slug: "corridor-map-elevation",
    mobile,
    selector: ".corridorMapPanel",
    verifyState: async page => {
      const state = await page.evaluate(() => {
        const panel = document.querySelector(".corridorMapPanel");
        const svg = document.querySelector(".corridorMapSvg");
        const mapBox = svg?.getBoundingClientRect();
        const elevation = document.querySelector(".elevationCanvas svg");
        const elevationBox = elevation?.getBoundingClientRect();
        return {
          mapVisible: !!panel && panel.getBoundingClientRect().height > 400,
          mapWidth: Math.round((mapBox?.width ?? 0) * 10) / 10,
          mapHeight: Math.round((mapBox?.height ?? 0) * 10) / 10,
          segments: document.querySelectorAll(".mapSegment").length,
          mapPins: document.querySelectorAll(".mapCheckpointPin").length,
          elevationPins: document.querySelectorAll(".elevationPin").length,
          elevationVisible: !!elevationBox && elevationBox.width > 200 && elevationBox.height > 120,
          freezingKind: document.querySelector(".elevationCard")?.getAttribute("data-freezing-kind") ?? "",
          selected: document.querySelector(".mapCheckpointPin[aria-pressed='true']")?.getAttribute("data-checkpoint") ?? "",
          elevationReadout: document.querySelector(".elevationReading")?.textContent?.replace(/\s+/g, " ").trim() ?? ""
        };
      });
      assert(state.mapVisible, "Corridor map panel not visible");
      assert(state.mapWidth > 200 && state.mapHeight > 120, `Corridor map too small: ${state.mapWidth}x${state.mapHeight}`);
      assert(state.segments === 5, `Expected 5 map segments, got ${state.segments}`);
      assert(state.mapPins === 6, `Expected 6 map pins, got ${state.mapPins}`);
      assert(state.elevationPins === 6, `Expected 6 elevation pins, got ${state.elevationPins}`);
      assert(state.elevationVisible, "Elevation profile not visible");
      assert(["level", "above", "below"].includes(state.freezingKind), `Unexpected freezing kind: ${state.freezingKind}`);
      assert(state.selected === "south_portal", `Expected South Portal map pin selected, got ${state.selected}`);
      assert(state.elevationReadout.includes("South Portal"), `Elevation readout missing South Portal: ${state.elevationReadout}`);
      return state;
    }
  });

  // 5 / 13 — Snow & Visibility Lens: blizzard, South Portal, +16h heavy snow.
  await openNav(page, "Snow Lens");
  await page.locator(".snowLens").waitFor({ timeout: 10000 });
  await page.locator(".lensCheckpoints [data-checkpoint='south_portal']").click();
  await page.getByRole("slider", { name: "Forecast hour scrubber" }).fill("16");
  await waitFor(page, () => {
    const canvas = document.querySelector(".lensCanvas");
    const stage = document.querySelector(".lensStage");
    return canvas?.getAttribute("data-hour") === "16"
      && stage?.getAttribute("data-surface") === "PACKED_SNOW"
      && (canvas?.width ?? 0) > 200 && (canvas?.height ?? 0) > 200
      && !!canvas?.getAttribute("data-frames");
  }, "blizzard South Portal Snow Lens canvas", 10000);
  await capture(page, tracker, {
    viewportLabel,
    label: "Snow Lens — Atal Tunnel Blizzard, South Portal (+16h)",
    slug: "snow-lens-blizzard-south-portal",
    mobile,
    selector: ".snowLens",
    verifyState: async page => {
      const state = await page.evaluate(() => {
        const canvas = document.querySelector(".lensCanvas");
        const stage = document.querySelector(".lensStage");
        const head = document.querySelector(".lensHead p")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
        const hud = Object.fromEntries([...document.querySelectorAll(".snowLens [data-metric]")]
          .map(cell => [cell.getAttribute("data-metric"), cell.textContent.replace(/\s+/g, " ").trim()]));
        return {
          header: head,
          checkpoint: document.querySelector(".lensCheckpoints button[aria-pressed='true']")?.getAttribute("data-checkpoint") ?? "",
          hour: canvas?.getAttribute("data-hour") ?? "",
          snowRate: canvas?.getAttribute("data-snow-rate") ?? "",
          visibilityM: canvas?.getAttribute("data-visible-m") ?? "",
          surface: stage?.getAttribute("data-surface") ?? "",
          frames: canvas?.getAttribute("data-frames") ?? "",
          canvasWidth: canvas?.width ?? 0,
          canvasHeight: canvas?.height ?? 0,
          hud,
          surfacePill: document.querySelector(".hudCell[data-metric='surface']")?.textContent?.replace(/\s+/g, " ").trim() ?? ""
        };
      });
      assert(state.header.includes("Atal Tunnel Blizzard"), `Snow Lens header not blizzard: ${state.header.slice(0, 120)}`);
      assert(state.header.includes("South Portal"), "Snow Lens header not South Portal");
      assert(state.header.includes("+16h"), "Snow Lens header not +16h");
      assert(state.checkpoint === "south_portal", `Expected South Portal lens checkpoint, got ${state.checkpoint}`);
      assert(state.hour === "16", `Expected lens hour 16, got ${state.hour}`);
      assert(state.surface === "PACKED_SNOW", `Expected packed snow surface, got ${state.surface}`);
      assert(Number(state.snowRate) > 3, `Expected heavy blizzard snow rate, got ${state.snowRate}`);
      assert(state.hud.snowfall?.includes("4.20"), `Unexpected snowfall HUD: ${state.hud.snowfall}`);
      assert(state.hud.temperature?.includes("−5.6"), `Unexpected temperature HUD: ${state.hud.temperature}`);
      assert(state.hud.visibility?.includes("35"), `Unexpected visibility HUD: ${state.hud.visibility}`);
      assert(state.hud.verdict?.includes("CLOSED"), `Unexpected verdict HUD: ${state.hud.verdict}`);
      assert(state.hud.freezing?.includes("<2,050"), `Unexpected freezing HUD: ${state.hud.freezing}`);
      assert(state.surfacePill.includes("Packed Snow"), `Unexpected surface readout: ${state.surfacePill}`);
      assert(state.canvasWidth > 200 && state.canvasHeight > 200 && state.frames !== "0", "Snow Lens canvas did not render");
      return state;
    }
  });

  // 6 / 14 — Hindi Copilot answer with Trace collapsed.
  await page.locator(".copilotFab").click();
  const drawer = page.locator(".copilotDrawer");
  await drawer.waitFor({ state: "visible", timeout: 8000 });
  await drawer.getByRole("button", { name: "हिन्दी", exact: true }).click();
  await drawer.getByLabel("Ask the copilot").fill("क्या 4x4 से साउथ पोर्टल जाना सुरक्षित है?");
  await drawer.getByRole("button", { name: "Send question" }).click();
  await drawer.locator(".copilotMsg.assistant[data-verified='true']").first().waitFor({ timeout: 12000 });
  await drawer.locator(".copilotMsg.pending").waitFor({ state: "hidden", timeout: 8000 }).catch(() => {});
  await capture(page, tracker, {
    viewportLabel,
    label: "Hindi Copilot Answer — Trace Collapsed",
    slug: "hindi-copilot-trace-collapsed",
    mobile,
    selector: ".copilotDrawer",
    verifyState: async page => {
      const state = await drawer.evaluate(root => {
        const assistant = root.querySelector(".copilotMsg.assistant:not(.pending)");
        const traceToggles = [...root.querySelectorAll(".copilotTraceToggle")];
        const text = assistant?.querySelector("p")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
        const rect = root.getBoundingClientRect();
        return {
          language: root.querySelector(".copilotLang button[aria-pressed='true']")?.textContent?.trim() ?? "",
          userMessages: root.querySelectorAll(".copilotMsg.user").length,
          assistantMessages: root.querySelectorAll(".copilotMsg.assistant:not(.pending)").length,
          verified: assistant?.getAttribute("data-verified") ?? "",
          source: assistant?.getAttribute("data-source") ?? "",
          answer: text.slice(0, 320),
          devanagari: /[\u0900-\u097F]/.test(text),
          traceCount: traceToggles.length,
          traceOpen: traceToggles.map(toggle => toggle.getAttribute("aria-expanded")),
          traceExpandedPanels: root.querySelectorAll(".copilotTrace").length,
          traceSummary: traceToggles[0]?.textContent?.replace(/\s+/g, " ").trim() ?? "",
          drawerOverflow: root.scrollWidth > root.clientWidth,
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        };
      });
      assert(state.language === "हिन्दी", `Copilot language not Hindi: ${state.language}`);
      assert(state.userMessages === 1 && state.assistantMessages === 1, `Unexpected Copilot message counts: ${state.userMessages}/${state.assistantMessages}`);
      assert(state.verified === "true", `Copilot answer not verified: ${state.verified}`);
      assert(state.devanagari, `Copilot answer is not Hindi: ${state.answer}`);
      assert(state.answer.includes("Atal Tunnel South Portal"), `Copilot answer missing South Portal: ${state.answer}`);
      assert(state.answer.includes("4×4 + Chains"), `Copilot answer missing 4x4 + Chains: ${state.answer}`);
      assert(!/\b(?:CLOSED[_ ]LIKELY|NO[_ -]GO|HIGH|MODERATE|LOW|WHIPSAW|HEAVY_SLUSH)\b/.test(state.answer), `Raw enum in Hindi answer: ${state.answer}`);
      assert(state.traceCount === 1, `Expected one Copilot Trace control, got ${state.traceCount}`);
      assert(state.traceSummary === "Trace", `Unexpected Trace summary: ${state.traceSummary}`);
      assert(state.traceOpen.every(open => open === "false"), `Copilot Trace should be collapsed: ${JSON.stringify(state.traceOpen)}`);
      assert(state.traceExpandedPanels === 0, `Copilot Trace panel should not be expanded: ${state.traceExpandedPanels}`);
      assert(!state.drawerOverflow, "Copilot drawer overflows horizontally");
      assert(state.width > 300 && state.height > 500, `Copilot drawer size unexpected: ${state.width}x${state.height}`);
      return state;
    }
  });
  await drawer.getByRole("button", { name: "Close copilot drawer" }).click();
  await drawer.waitFor({ state: "hidden", timeout: 5000 });

  // 7 / 15 — Field Sensor simulated stream with both charts.
  await openNav(page, "Field Sensor");
  await page.locator(".fieldSensor").waitFor({ timeout: 10000 });
  await page.locator(".sensorSimBtn").click();
  await waitFor(page, () => {
    const sensor = document.querySelector(".fieldSensor");
    const temperature = document.querySelector('.sensorChart[data-chart="temperature"]');
    const pressure = document.querySelector('.sensorChart[data-chart="pressure"]');
    return sensor?.getAttribute("data-sensor-source") === "SIMULATED"
      && Number(sensor?.getAttribute("data-reading-count")) >= 20
      && Number(temperature?.getAttribute("data-points")) >= 20
      && Number(pressure?.getAttribute("data-points")) >= 20;
  }, "simulated Field Sensor with both charts", 10000);
  await capture(page, tracker, {
    viewportLabel,
    label: "Field Sensor — Simulated Stream + Both Charts",
    slug: "field-sensor-simulated-both-charts",
    mobile,
    selector: ".fieldSensor",
    verifyState: async page => {
      const state = await page.evaluate(() => {
        const sensor = document.querySelector(".fieldSensor");
        const charts = [...document.querySelectorAll(".fieldSensor .sensorChart")];
        return {
          source: sensor?.getAttribute("data-sensor-source") ?? "",
          readings: Number(sensor?.getAttribute("data-reading-count") ?? 0),
          squall: sensor?.getAttribute("data-squall") ?? "",
          badge: document.querySelector(".fieldSensor .sensorSourceBadge")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
          checkpoint: document.querySelector(".fieldSensor .sensorCheckpoints button[aria-pressed='true']")?.getAttribute("data-checkpoint") ?? "",
          simButton: document.querySelector(".fieldSensor .sensorSimBtn")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
          deltaC: document.querySelector(".fieldSensor [data-model-delta-c]")?.getAttribute("data-model-delta-c") ?? "",
          banner: document.querySelector(".fieldSensor .squallBanner")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
          chartCards: document.querySelectorAll(".fieldSensor .sensorChartCard").length,
          charts: charts.map(chart => {
            const rect = chart.getBoundingClientRect();
            return {
              chart: chart.getAttribute("data-chart"),
              points: Number(chart.getAttribute("data-points") ?? 0),
              width: Math.round(rect.width),
              height: Math.round(rect.height)
            };
          })
        };
      });
      assert(state.source === "SIMULATED", `Field Sensor source not SIMULATED: ${state.source}`);
      assert(/Simulated sensor/i.test(state.badge), `Field Sensor badge missing simulated label: ${state.badge}`);
      assert(/Stop simulator/i.test(state.simButton), `Field Sensor simulator not stream: ${state.simButton}`);
      assert(state.readings >= 20, `Field Sensor expected >=20 readings, got ${state.readings}`);
      assert(state.squall === "true", `Field Sensor expected squall alert, got ${state.squall}`);
      assert(/Local squall \/ incoming snow front/i.test(state.banner), `Field Sensor squall banner missing: ${state.banner}`);
      assert(state.deltaC !== "" && Number(state.deltaC) <= -1.5, `Field Sensor model lag delta unexpected: ${state.deltaC}`);
      assert(state.chartCards === 2 && state.charts.length === 2, `Field Sensor expected 2 charts, got ${state.charts.length}`);
      const temperature = state.charts.find(chart => chart.chart === "temperature");
      const pressure = state.charts.find(chart => chart.chart === "pressure");
      assert(temperature?.points >= 20 && temperature.width > 200 && temperature.height > 50, `Temperature chart incomplete: ${JSON.stringify(temperature)}`);
      assert(pressure?.points >= 20 && pressure.width > 200 && pressure.height > 50, `Pressure chart incomplete: ${JSON.stringify(pressure)}`);
      return state;
    }
  });

  // 8 / 16 — System & Proof architecture pipeline.
  await openNav(page, "System & Proof");
  await page.locator(".archFinOps").waitFor({ timeout: 10000 });
  await waitFor(page, () => {
    const strip = document.querySelector(".healthStrip");
    const source = strip?.getAttribute("data-health-source");
    return document.querySelectorAll(".archNode").length === 12
      && !!source && source !== "LOADING";
  }, "architecture pipeline and health strip", 12000);
  await capture(page, tracker, {
    viewportLabel,
    label: "System & Proof — Architecture Pipeline & FinOps",
    slug: "system-proof-architecture-pipeline",
    mobile,
    selector: ".archFinOps",
    verifyState: async page => {
      const state = await page.evaluate(() => {
        const arch = document.querySelector(".archFinOps");
        const pipeline = document.querySelector(".archPipeline");
        const strip = document.querySelector(".healthStrip");
        const cost = document.querySelector(".healthCell[data-metric='idle-cost']");
        return {
          activeLayer: arch?.getAttribute("data-active-layer") ?? "",
          stages: document.querySelectorAll(".archStage").length,
          nodes: document.querySelectorAll(".archNode").length,
          pipelineVisible: !!pipeline && pipeline.getBoundingClientRect().height > 200,
          healthSource: strip?.getAttribute("data-health-source") ?? "",
          degraded: strip?.getAttribute("data-degraded") ?? "",
          killSwitches: document.querySelector(".healthCell[data-metric='kill-switches']")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
          idleCost: cost?.textContent?.replace(/\s+/g, " ").trim() ?? "",
          costRows: document.querySelectorAll(".costRow[data-cost-service]").length
        };
      });
      assert(state.stages === 5, `Expected 5 architecture stages, got ${state.stages}`);
      assert(state.nodes === 12, `Expected 12 architecture nodes, got ${state.nodes}`);
      assert(state.pipelineVisible, "Architecture pipeline not visible");
      assert(state.healthSource === "LOCAL_FIXTURE", `Expected LOCAL_FIXTURE health, got ${state.healthSource}`);
      assert(state.degraded === "false", `System health unexpectedly degraded: ${state.degraded}`);
      assert(state.killSwitches.includes("3 / 3 enabled"), `Kill-switches strip unexpected: ${state.killSwitches}`);
      assert(state.idleCost.includes("$0.34"), `Idle cost estimate unexpected: ${state.idleCost}`);
      assert(state.costRows === 7, `Expected 7 cost rows, got ${state.costRows}`);
      return state;
    }
  });

  if (mobile) {
    const overflow = await documentOverflow(page);
    assert(!overflow.overflow, `Mobile document overflow at end: ${overflow.scrollWidth} > ${overflow.innerWidth}`);
  }
  await context.close();
}

await runViewport({ width: 1440, height: 900, mobile: false });
await runViewport({ width: 390, height: 844, mobile: true });
await browser.close();

assert(pages.length === 16, `Expected exactly 16 captures, got ${pages.length}`);
const uniqueHashes = new Set(pages.map(page => page.sha256));
assert(uniqueHashes.size === pages.length, `Expected 16 distinct screenshots, got ${uniqueHashes.size} unique files`);

await writeFile(tempManifestJson, JSON.stringify(pages.map(page => ({ path: page.path, label: page.label })), null, 2));
const assembly = spawnSync("python", [resolve(__dirname, "assemble-ui-audit-pdf.py"), tempManifestJson, pdfPath], { encoding: "utf8" });
await rm(tempManifestJson, { force: true });
if (assembly.status !== 0) {
  process.stderr.write(assembly.stdout ?? "");
  process.stderr.write(assembly.stderr ?? "");
  throw new Error("PDF assembly failed with exit code " + assembly.status);
}
const pdfInfo = JSON.parse(assembly.stdout.trim().split("\n").at(-1));
assert(pdfInfo.pages === 16, `Expected PDF with 16 pages, got ${pdfInfo.pages}`);
const pdfStat = await stat(pdfPath);

const errorsLines = [];
for (const page of pages) {
  const details = [];
  if (page.consoleErrors.length) details.push(`console.error x${page.consoleErrors.length}: ${page.consoleErrors.join(" | ")}`);
  if (page.pageErrors.length) details.push(`pageerror x${page.pageErrors.length}: ${page.pageErrors.join(" | ")}`);
  if (page.failedRequests.length) details.push(`failedRequest x${page.failedRequests.length}: ${page.failedRequests.join(" | ")}`);
  if (page.httpErrors.length) details.push(`http>=400 x${page.httpErrors.length}: ${page.httpErrors.join(" | ")}`);
  details.push(`overflow=${page.documentOverflow} (scrollWidth=${page.documentScrollWidth}, innerWidth=${page.documentInnerWidth})`);
  errorsLines.push(`  ${page.label}: ${details.join("; ")}`);
}
const overflowAny = pages.some(page => page.documentOverflow);

const summaryLines = [
  "PassShift Unified UI Audit v4 — Capture Summary",
  `Timestamp: ${new Date().toISOString()}`,
  `URL: ${url}`,
  `PDF: ${pdfPath}`,
  `PDF size: ${(pdfStat.size / 1024 / 1024).toFixed(2)} MB (${pdfStat.size} bytes)`,
  `PDF pages: ${pdfInfo.pages}`,
  `Captured PNGs: ${pages.length}`,
  `Console errors (total): ${consoleErrors.length}`,
  `Page errors (total): ${pageErrors.length}`,
  `Failed requests (total): ${failedRequests.length}`,
  `HTTP >=400 responses (total): ${httpErrors.length}`,
  `Document horizontal overflow: ${overflowAny ? "YES" : "NO"}`,
  `Overflow checks: ${pages.map(page => `${page.number}:${page.documentOverflow}`).join(", ")}`,
  "",
  "Pages (exact PDF order):",
  ...pages.map(page => `  ${page.label} | ${page.file} | ${page.width}x${page.height} | ${page.fullPage ? "fullPage" : page.selector ? `element:${page.selector}` : "viewport"} | console.errors=${page.consoleErrors.length} | pageerrors=${page.pageErrors.length} | failedRequests=${page.failedRequests.length} | httpErrors=${page.httpErrors.length} | overflow=${page.documentOverflow}`),
  "",
  "Captured subject checks:",
  ...pages.map(page => `  ${page.label}: ${JSON.stringify(page.state)}`),
  "",
  "Per-page error and overflow detail:",
  ...errorsLines,
  "",
  "Console.error messages:",
  ...(consoleErrors.length ? consoleErrors.map(message => `  - ${message}`) : ["  (none)"]),
  "Pageerror messages:",
  ...(pageErrors.length ? pageErrors.map(message => `  - ${message}`) : ["  (none)"]),
  "Failed request messages:",
  ...(failedRequests.length ? failedRequests.map(message => `  - ${message}`) : ["  (none)"]),
  "HTTP >=400 messages:",
  ...(httpErrors.length ? httpErrors.map(message => `  - ${message}`) : ["  (none)"])
];
const manifestText = summaryLines.join("\n") + "\n";
await writeFile(manifestPath, manifestText);
process.stdout.write("\n" + manifestText);

const failures = [];
if (pages.length !== 16) failures.push(`expected 16 captures, got ${pages.length}`);
if (uniqueHashes.size !== pages.length) failures.push(`duplicate screenshots: ${pages.length - uniqueHashes.size}`);
if (consoleErrors.length) failures.push(`console errors x${consoleErrors.length}`);
if (pageErrors.length) failures.push(`page errors x${pageErrors.length}`);
if (failedRequests.length) failures.push(`failed requests x${failedRequests.length}`);
if (httpErrors.length) failures.push(`HTTP >=400 responses x${httpErrors.length}`);
if (overflowAny) failures.push(`document overflow on captures ${pages.filter(page => page.documentOverflow).map(page => page.number).join(", ")}`);
if (failures.length) throw new Error("Unified UI audit failed: " + failures.join("; "));
