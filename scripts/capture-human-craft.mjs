import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");
const outDir = resolve(repoRoot, "audit-screens/human-craft");
const url = process.argv.find(arg => arg.startsWith("--url="))?.slice(6)
  ?? process.env.PASSHIFT_URL ?? "http://127.0.0.1:4322/";

const chromePath = process.env.CHROME_PATH
  ?? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"]
    .find(path => existsSync(path));

async function loadPlaywright() {
  try { return await import("playwright"); }
  catch {
    return await import(pathToFileURL(resolve(repoRoot, "node_modules/.cache/passshift/browser-mcp/node_modules/playwright/index.mjs")).href);
  }
}
const { chromium } = await loadPlaywright();
await mkdir(outDir, { recursive: true });

const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];
const httpErrors = [];
const captures = [];
let captureNumber = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitFor(page, predicate, label, timeout = 12000) {
  try { await page.waitForFunction(predicate, null, { timeout }); }
  catch (error) { throw new Error(`Timed out waiting for ${label}: ${String(error.message).split("\n")[0]}`); }
}

async function documentOverflow(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    innerWidth: window.innerWidth,
    overflow: document.documentElement.scrollWidth > window.innerWidth || document.body.scrollWidth > window.innerWidth
  }));
}

async function tapTargetViolations(page) {
  return page.evaluate(() => {
    const selector = "button, a, select, summary, [role='button'], input[type='range']";
    const visible = element => {
      if (element.closest("[hidden]")) return false;
      const style = getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || style.pointerEvents === "none") return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    return [...document.querySelectorAll(selector)].filter(visible).flatMap(element => {
      const rect = element.getBoundingClientRect();
      if (rect.width >= 43.5 && rect.height >= 43.5) return [];
      const text = (element.getAttribute("aria-label") || element.textContent || "").replace(/\s+/g, " ").trim().slice(0, 48);
      return [`${element.tagName.toLowerCase()}.${String(element.className || "").split(" ")[0]} "${text}" ${Math.round(rect.width)}x${Math.round(rect.height)}`];
    });
  });
}

async function typeAndLayoutChecks(page) {
  return page.evaluate(() => {
    const bodyFont = getComputedStyle(document.body).fontFamily;
    const monoEl = document.querySelector(".scenarioHourReadout b, .healthCell b, .sensorReadout b, .exposureCard b, .runStamp, h1 small");
    const monoFont = monoEl ? getComputedStyle(monoEl).fontFamily : getComputedStyle(document.body).fontFamily;
    const visibleText = document.body.innerText;
    const enumLeak = visibleText.match(/\b(?:NO_GO|CLOSED_LIKELY|RESTRICTED_4X4|2WD_HATCHBACK)\b/g) ?? [];
    const judgeLeak = /make sure judges|deterministic hourly replay|deterministic canvas weather renderer/i.test(visibleText);
    const svgSelectNone = getComputedStyle(document.querySelector("svg") ?? document.body).userSelect;
    return {
      bodyFont, monoFont, enumLeak, judgeLeak,
      bodyHasTabular: getComputedStyle(document.body).fontVariantNumeric,
      svgSelectNone,
      sourceStamps: [...document.querySelectorAll(".sourceStamp")].filter(el => getComputedStyle(el).display !== "none").map(el => el.textContent.trim()),
      visibleReplayBadges: [...document.querySelectorAll(".replayBadge")].filter(el => el.getBoundingClientRect().width > 0).length
    };
  });
}

async function waitSettled(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await page.waitForTimeout(350);
}

async function capture(page, viewportLabel, { slug, label, fullPage = false, selector = null, mobile = false, verifyState }) {
  const startConsole = consoleErrors.length;
  const startPageErrors = pageErrors.length;
  const startFailed = failedRequests.length;
  const startHttp = httpErrors.length;
  if (selector) {
    const target = page.locator(selector).first();
    await target.waitFor({ state: "visible", timeout: 15000 });
    await target.scrollIntoViewIfNeeded();
    if (!selector.includes("copilotDrawer")) {
      await page.evaluate(() => window.scrollBy(0, -84));
      await page.waitForTimeout(60);
    }
  } else {
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  await waitSettled(page);
  const overflow = await documentOverflow(page);
  const touch = mobile ? await tapTargetViolations(page) : [];
  const state = verifyState ? await verifyState(page) : null;
  captureNumber += 1;
  const number = String(captureNumber).padStart(2, "0");
  const prefix = mobile ? "mobile" : "desktop";
  const file = `${prefix}-${number}-${slug}.png`;
  const path = resolve(outDir, file);
  if (selector) await page.locator(selector).first().screenshot({ path, animations: "disabled", caret: "hide" });
  else await page.screenshot({ path, fullPage, animations: "disabled", caret: "hide" });
  const buffer = await readFile(path);
  const entry = {
    number, viewport: viewportLabel, label, file, path,
    width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20),
    sha256: createHash("sha256").update(buffer).digest("hex"),
    fullPage, selector: selector ?? null,
    overflow,
    tapTargetViolations: touch,
    consoleErrors: consoleErrors.slice(startConsole),
    pageErrors: pageErrors.slice(startPageErrors),
    failedRequests: failedRequests.slice(startFailed),
    httpErrors: httpErrors.slice(startHttp),
    state
  };
  captures.push(entry);
  console.log(`${number} | ${viewportLabel} | ${label} -> ${file} (${entry.width}x${entry.height}) overflow=${overflow.overflow} taps=${touch.length}`);
  return entry;
}

async function waitLiveReady(page) {
  await waitFor(page, () => {
    const crossing = document.querySelector("#crossing");
    if (!crossing) return false;
    const verdict = crossing.getAttribute("data-verdict");
    return !!verdict && verdict !== "LOADING" && !document.querySelector(".placeholder");
  }, "live forecast hero", 20000);
}

async function openNav(page, name) {
  await page.getByRole("navigation", { name: "Crossing tools" })
    .getByRole("button", { name, exact: true }).click();
}

async function selectScenario(page, id) {
  await page.locator(".modeTrigger").click();
  await page.getByRole("menu", { name: "Scenarios" }).waitFor({ timeout: 8000 });
  await page.locator(`.modeMenu [data-scenario="${id}"]`).click();
  await page.locator(`.scenarioHero[data-scenario-id="${id}"]`).waitFor({ timeout: 12000 });
  await page.locator(".modeMenu").waitFor({ state: "hidden", timeout: 5000 });
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function createSession(browser, width, height, mobile = false) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    hasTouch: mobile,
    isMobile: mobile,
    reducedMotion: "reduce",
    timezoneId: "Asia/Kolkata",
    locale: "en-IN"
  });
  const page = await context.newPage();
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("requestfailed", request => {
    const failure = request.failure()?.errorText ?? "";
    if (!/ERR_ABORTED/i.test(failure)) failedRequests.push(`${request.method()} ${request.url()} (${failure || "failed"})`);
  });
  page.on("response", response => { if (response.status() >= 400) httpErrors.push(`${response.status()} ${response.request().method()} ${response.url()}`); });
  return { context, page };
}

async function runViewport(browser, { width, height, mobile }) {
  const viewportLabel = `${mobile ? "Mobile" : "Desktop"} ${width}x${height}`;
  const { context, page } = await createSession(browser, width, height, mobile);
  await page.goto(url, { waitUntil: "networkidle" });
  await waitLiveReady(page);
  await page.evaluate(() => window.scrollTo(0, 0));

  // 1. Live Overview
  await capture(page, viewportLabel, {
    slug: "live-overview", label: "Live Overview", fullPage: true, mobile,
    verifyState: async page => {
      const state = await page.evaluate(() => {
        const hero = document.querySelector("#crossing");
        return {
          verdict: hero?.getAttribute("data-verdict") ?? "",
          tabs: [...document.querySelectorAll(".navTrustBar .tabs button")].map(b => b.textContent.trim()),
          sourceStamps: [...document.querySelectorAll(".sourceStamp")].map(el => el.textContent.trim()),
          replayBadges: [...document.querySelectorAll(".replayBadge")].filter(el => el.getBoundingClientRect().width > 0).length
        };
      });
      const type = await typeAndLayoutChecks(page);
      assert(state.sourceStamps.length === 1 && state.sourceStamps[0] === "Local fixture", `Live top-bar stamp unexpected: ${JSON.stringify(state.sourceStamps)}`);
      assert(state.replayBadges === 0, "Duplicate replay badge visible in live view");
      assert(type.bodyFont.includes("Manrope"), `Body font is not Manrope: ${type.bodyFont}`);
      assert(type.monoFont.includes("JetBrains Mono"), `Telemetry font is not JetBrains Mono: ${type.monoFont}`);
      assert(type.enumLeak.length === 0, `Raw enum leak in visible text: ${type.enumLeak.join(", ")}`);
      assert(!type.judgeLeak, "Internal meta phrase leak in visible text");
      assert(type.svgSelectNone === "none", `Decorative SVG selectable: ${type.svgSelectNone}`);
      return { ...state, bodyFont: type.bodyFont, monoFont: type.monoFont };
    }
  });

  // 2. Scenario Overview — Forecast Whipsaw
  await selectScenario(page, "FORECAST_WHIPSAW");
  await page.locator(".scenarioOverview").waitFor({ timeout: 10000 });
  await capture(page, viewportLabel, {
    slug: "scenario-overview-whipsaw", label: "Scenario Overview — Forecast Whipsaw", fullPage: true, mobile,
    verifyState: async page => {
      const state = await page.evaluate(() => ({
        scenario: document.querySelector(".scenarioHero")?.getAttribute("data-scenario-id") ?? "",
        verdict: document.querySelector(".scenarioHero")?.getAttribute("data-verdict") ?? "",
        rows: document.querySelectorAll(".scenarioOverview .riskTable tr.riskRow[data-checkpoint]").length,
        headers: [...document.querySelectorAll(".scenarioOverview .riskTable thead th")].map(th => th.textContent.replace(/\s+/g, " ").trim()),
        snowBars: document.querySelectorAll(".trendChart .snowBar").length,
        sourceStamps: [...document.querySelectorAll(".sourceStamp")].map(el => el.textContent.trim()),
        replayBadges: [...document.querySelectorAll(".replayBadge")].filter(el => el.getBoundingClientRect().width > 0).length,
        trendScrollable: (() => { const el = document.querySelector(".trendScroll"); return el ? el.scrollWidth > el.clientWidth : false; })()
      }));
      const type = await typeAndLayoutChecks(page);
      assert(state.scenario === "FORECAST_WHIPSAW", `Scenario not selected: ${state.scenario}`);
      assert(state.rows === 6, `Expected 6 checkpoint rows, got ${state.rows}`);
      assert(state.snowBars > 0, "Trend snow bars missing");
      assert(state.sourceStamps.length === 1 && state.sourceStamps[0] === "Simulated replay", `Scenario top-bar stamp unexpected: ${JSON.stringify(state.sourceStamps)}`);
      assert(state.replayBadges === 0, "Duplicate replay badge visible in scenario view");
      assert(type.enumLeak.length === 0, `Raw enum leak: ${type.enumLeak.join(", ")}`);
      return state;
    }
  });

  // 3. Trip Simulator
  await openNav(page, "Trip & Map");
  await page.locator(".simulator").waitFor({ timeout: 10000 });
  await capture(page, viewportLabel, {
    slug: "trip-simulator", label: "Trip Simulator", selector: ".simulator", mobile,
    verifyState: async page => {
      const state = await page.evaluate(() => ({
        directionOptions: document.querySelectorAll(".simDirection button").length,
        duplicateVehicleGrid: document.querySelectorAll(".simulator .vehicleClassButtons, .simulator .vehicleClassSelector").length,
        trap: document.querySelector(".returnTrapBanner")?.getAttribute("data-trap") ?? "",
        caption: document.querySelector(".simulator .sectionCaption")?.textContent.replace(/\s+/g, " ").trim() ?? "",
        footnote: document.querySelector(".simulator .simFootnote")?.textContent ?? ""
      }));
      assert(state.directionOptions === 2, `Expected 2 direction buttons, got ${state.directionOptions}`);
      assert(state.duplicateVehicleGrid === 0, "Duplicate vehicle selector still inside Trip Simulator");
      assert(state.footnote === "", "Verbose simulator disclaimer still present");
      return state;
    }
  });

  // 4. Snow Lens — blizzard at South Portal +16h
  await selectScenario(page, "ATAL_TUNNEL_BLIZZARD");
  await openNav(page, "Snow Lens");
  await page.locator(".snowLens").waitFor({ timeout: 10000 });
  await page.locator(".lensCheckpoints [data-checkpoint='south_portal']").click();
  await page.getByRole("slider", { name: "Forecast hour scrubber" }).fill("16");
  await waitFor(page, () => {
    const canvas = document.querySelector(".lensCanvas");
    const stage = document.querySelector(".lensStage");
    return canvas?.getAttribute("data-hour") === "16" && stage?.getAttribute("data-surface") === "PACKED_SNOW"
      && (canvas?.width ?? 0) > 200 && !!canvas?.getAttribute("data-frames");
  }, "snow lens canvas +16h", 10000);
  await capture(page, viewportLabel, {
    slug: "snow-lens", label: "Snow Lens — Atal Tunnel Blizzard", selector: ".snowLens", mobile,
    verifyState: async page => {
      const state = await page.evaluate(() => {
        const hudCells = [...document.querySelectorAll(".snowLens .lensHudRow .hudCell")];
        const rect = el => el ? el.getBoundingClientRect() : null;
        const stage = document.querySelector(".lensStage");
        const hud = document.querySelector(".snowLens .lensHud");
        return {
          hudCells: hudCells.map(cell => cell.getAttribute("data-metric")),
          hudCount: hudCells.length,
          surfacePill: document.querySelectorAll(".lensSurfacePill").length,
          hudInsideStage: !!hud && !!stage && rect(hud).top >= rect(stage).top && rect(hud).bottom <= rect(stage).bottom,
          hudOverflow: !!hud && hud.scrollWidth > hud.clientWidth + 1,
          footer: document.querySelector(".snowLens .sectionCaption")?.textContent.replace(/\s+/g, " ").trim() ?? "",
          footnote: document.querySelector(".snowLens .lensFootnote")?.textContent ?? "",
          verdict: document.querySelector(".hudCell[data-metric='verdict']")?.textContent.replace(/\s+/g, " ").trim() ?? "",
          freezing: document.querySelector("[data-metric='freezing']")?.textContent.replace(/\s+/g, " ").trim() ?? ""
        };
      });
      assert(state.hudCount === 6 && state.hudCells.includes("surface"), `HUD cells unexpected: ${state.hudCells.join(",")}`);
      assert(state.surfacePill === 0, "Old floating surface pill still present");
      assert(state.hudInsideStage && !state.hudOverflow, `HUD strip clipped/overflowing: inside=${state.hudInsideStage} overflow=${state.hudOverflow}`);
      assert(state.footnote === "", "Verbose lens footnote still present");
      assert(state.verdict.includes("CLOSED") && !state.verdict.includes("CLOSED LIKELY"), `Snow lens verdict label unexpected: ${state.verdict}`);
      return state;
    }
  });

  // 5. Corridor Map + Elevation
  await openNav(page, "Trip & Map");
  await page.locator(".localToolTabs").getByRole("button", { name: "Corridor Map", exact: true }).click();
  await page.locator(".corridorMapPanel").waitFor({ timeout: 10000 });
  await waitFor(page, () => !(document.querySelector(".hazardPanel")?.textContent ?? "").includes("Loading recent reports"), "hazard panel ready", 10000);
  await capture(page, viewportLabel, {
    slug: "corridor-map-elevation", label: "Corridor Map + Elevation Profile", selector: ".corridorMapPanel", mobile,
    verifyState: async page => {
      const state = await page.evaluate(() => {
        const canvas = document.querySelector(".elevationCanvas");
        const svg = canvas?.querySelector("svg");
        const pins = [...document.querySelectorAll(".elevationPin")];
        const svgRect = svg?.getBoundingClientRect();
        const canvasRect = canvas?.getBoundingClientRect();
        const vb = svg?.viewBox?.baseVal;
        const lock = pins.map(pin => {
          const rect = pin.getBoundingClientRect();
          return { checkpoint: pin.getAttribute("data-checkpoint"), cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
        });
        const expected = [...document.querySelectorAll(".elevCheckpoint")].map(group => {
          const circle = group.querySelector("circle");
          void circle;
          return { checkpoint: group.getAttribute("data-checkpoint") };
        });
        return {
          segments: document.querySelectorAll(".mapSegment").length,
          mapPins: document.querySelectorAll(".mapCheckpointPin").length,
          hazardPins: document.querySelectorAll(".hazardPin").length,
          elevationPins: pins.length,
          freezeKind: document.querySelector(".elevationCard")?.getAttribute("data-freezing-kind") ?? "",
          freezeBadge: document.querySelector(".elevFreezeBadge text")?.textContent ?? "",
          freezeInside: (() => {
            const badge = document.querySelector(".elevFreezeBadge rect")?.getBoundingClientRect();
            return !!badge && !!svgRect && badge.right <= svgRect.right + 0.5 && badge.left >= svgRect.left - 0.5;
          })(),
          pinsLocked: lock.length === 6 && lock.every(item => {
            return item.cx >= (canvasRect?.left ?? 0) && item.cx <= (canvasRect?.right ?? 0) && item.cy >= (canvasRect?.top ?? 0) && item.cy <= (canvasRect?.bottom ?? 0);
          }),
          viewBox: vb ? `${vb.width}x${vb.height}` : "",
          expected: expected.length
        };
      });
      const type = await typeAndLayoutChecks(page);
      assert(state.segments === 5 && state.mapPins === 6 && state.elevationPins === 6, `Map counts unexpected: ${JSON.stringify(state)}`);
      assert(state.freezeInside, "Freezing-level badge clipped on the right margin");
      assert(state.pinsLocked, "Elevation checkpoint pins escaped the profile canvas");
      assert(type.enumLeak.length === 0, `Raw enum leak: ${type.enumLeak.join(", ")}`);
      return state;
    }
  });

  // 6. Copilot Drawer — Hindi reply, single footer row, collapsed trace
  await page.locator(".copilotFab").click();
  const drawer = page.locator(".copilotDrawer");
  await drawer.waitFor({ state: "visible", timeout: 8000 });
  await drawer.getByRole("button", { name: "हिन्दी", exact: true }).click();
  await drawer.getByLabel("Ask the copilot").fill("क्या 4x4 से साउथ पोर्टल जाना सुरक्षित है?");
  await drawer.getByRole("button", { name: "Send question" }).click();
  await drawer.locator(".copilotMsg.assistant[data-verified='true']").first().waitFor({ timeout: 12000 });
  await drawer.locator(".copilotMsg.pending").waitFor({ state: "hidden", timeout: 8000 }).catch(() => {});
  await capture(page, viewportLabel, {
    slug: "copilot-drawer", label: "Copilot Drawer — Hindi Reply", selector: ".copilotDrawer", mobile,
    verifyState: async page => {
      const state = await drawer.evaluate(root => {
        const assistant = root.querySelector(".copilotMsg.assistant:not(.pending)");
        const text = assistant?.querySelector("p")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
        const footer = assistant?.querySelector(".copilotFooter");
        return {
          answer: text.slice(0, 320),
          devanagari: /[\u0900-\u097F]/.test(text),
          enumLeak: text.match(/\b(?:CLOSED[_ ]LIKELY|NO[_ -]GO|HIGH|MODERATE|LOW|WHIPSAW|HEAVY_SLUSH|GO|CAUTION)\b/g) ?? [],
          englishLeak: text.match(/\b(?:whiteout|portal closure|safe to drive|best crossing window)\b/i)?.join(", ") ?? "",
          footerItems: footer ? [...footer.children].map(el => el.textContent.replace(/\s+/g, " ").trim()) : [],
          footerRows: footer ? (() => {
            const tops = [...footer.children].map(el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; }).sort((a, b) => a - b);
            return tops.reduce((rows, top, index) => index === 0 || top - tops[index - 1] > 12 ? rows + 1 : rows, 0);
          })() : 99,
          traceOpen: root.querySelectorAll(".copilotTrace").length,
          oldProvenance: root.querySelectorAll(".copilotProvenance").length,
          oldDetails: root.querySelectorAll("details.copilotTrace").length,
          drawerOverflow: root.scrollWidth > root.clientWidth,
          width: Math.round(root.getBoundingClientRect().width),
          height: Math.round(root.getBoundingClientRect().height)
        };
      });
      assert(state.devanagari, `Hindi reply not Devanagari: ${state.answer}`);
      assert(state.enumLeak.length === 0, `English/enum leak in Hindi reply: ${state.enumLeak.join(", ")} | ${state.answer}`);
      assert(!state.englishLeak, `English phrase leak in Hindi reply: ${state.englishLeak}`);
      assert(state.footerItems.some(item => item.includes("Verified")), `Verified footer item missing: ${JSON.stringify(state.footerItems)}`);
      assert(state.footerItems.length >= 2 && state.footerItems.length <= 3, `Footer row should have 2-3 items: ${JSON.stringify(state.footerItems)}`);
      assert(state.footerRows <= 1, `Copilot footer wraps onto ${state.footerRows} rows`);
      assert(state.traceOpen === 0, "Trace should be collapsed by default");
      assert(state.oldProvenance === 0 && state.oldDetails === 0, "Old Copilot provenance/details markup still present");
      assert(!state.drawerOverflow, "Copilot drawer overflows horizontally");
      return state;
    }
  });
  await drawer.getByRole("button", { name: "Close copilot drawer" }).click();
  await drawer.waitFor({ state: "hidden", timeout: 5000 });

  // 7. Field Sensor — seeded stream, side-by-side charts
  await openNav(page, "Field Sensor");
  await page.locator(".fieldSensor").waitFor({ timeout: 10000 });
  await page.locator(".sensorSimBtn").click();
  await waitFor(page, () => {
    const sensor = document.querySelector(".fieldSensor");
    const temp = document.querySelector('.sensorChart[data-chart="temperature"]');
    const pressure = document.querySelector('.sensorChart[data-chart="pressure"]');
    return sensor?.getAttribute("data-sensor-source") === "SIMULATED" && Number(sensor?.getAttribute("data-reading-count")) >= 20
      && Number(temp?.getAttribute("data-points")) >= 20 && Number(pressure?.getAttribute("data-points")) >= 20;
  }, "simulated field sensor", 10000);
  await capture(page, viewportLabel, {
    slug: "field-sensor", label: "Field Sensor — Simulated Stream", selector: ".fieldSensor", mobile,
    verifyState: async page => {
      const state = await page.evaluate(() => {
        const cards = [...document.querySelectorAll(".fieldSensor .sensorChartCard")];
        const charts = [...document.querySelectorAll(".fieldSensor .sensorChart")];
        const rects = cards.map(card => card.getBoundingClientRect());
        return {
          readings: Number(document.querySelector(".fieldSensor")?.getAttribute("data-reading-count") ?? 0),
          points: charts.map(chart => Number(chart.getAttribute("data-points") ?? 0)),
          sideBySide: rects.length === 2 ? Math.abs(rects[0].top - rects[1].top) < 8 : false,
          sources: document.querySelector(".sensorSourceBadge")?.textContent.replace(/\s+/g, " ").trim() ?? "",
          footer: document.querySelector(".fieldSensor .sectionCaption")?.textContent.replace(/\s+/g, " ").trim() ?? "",
          oldFooter: document.querySelector(".fieldSensor .sensorFootnote")?.textContent ?? "",
          modeNote: document.querySelector(".fieldSensor .sensorModeNote")?.textContent.replace(/\s+/g, " ").trim() ?? ""
        };
      });
      assert(state.readings >= 20 && state.points.every(p => p >= 20), `Seeded chart points unexpected: ${JSON.stringify(state.points)}`);
      if (!mobile) assert(state.sideBySide, "Field Sensor charts are not side-by-side on desktop");
      assert(state.oldFooter === "", "Verbose sensor footnote still present");
      assert(state.modeNote.length < 90, `Sensor mode note still verbose: ${state.modeNote}`);
      return state;
    }
  });

  // 8. AWS Architecture
  await openNav(page, "System & Proof");
  await page.locator(".archFinOps").waitFor({ timeout: 10000 });
  await waitFor(page, () => {
    const strip = document.querySelector(".healthStrip");
    const source = strip?.getAttribute("data-health-source");
    return document.querySelectorAll(".archStage").length === 5 && document.querySelectorAll(".archNode").length === 12
      && !!source && source !== "LOADING";
  }, "architecture pipeline + health", 12000);
  await capture(page, viewportLabel, {
    slug: "aws-architecture", label: "AWS Architecture & FinOps", selector: ".archFinOps", mobile,
    verifyState: async page => {
      const state = await page.evaluate(() => {
        const links = [...document.querySelectorAll(".archFlowLink span")];
        const clipped = links.filter(span => {
          const rect = span.getBoundingClientRect();
          return span.scrollWidth > span.clientWidth + 1 || rect.width === 0 || rect.height === 0;
        }).map(span => span.textContent);
        const pipeline = document.querySelector(".archPipeline");
        const stages = [...document.querySelectorAll(".archStage")].map(el => el.getBoundingClientRect());
        const vertical = stages.length === 5 && stages.every((rect, index) => index === 0 || rect.top >= stages[index - 1].bottom - 1);
        const horizontal = stages.length === 5 && stages.every((rect, index) => index === 0 || rect.left >= stages[index - 1].right - 1);
        const h2 = document.querySelector(".archHead h2")?.textContent.trim() ?? "";
        const archOverflow = pipeline ? pipeline.scrollWidth > pipeline.clientWidth + 1 : true;
        return {
          stages: stages.length,
          nodes: document.querySelectorAll(".archNode").length,
          clippedLinks: clipped,
          vertical, horizontal, archOverflow, h2,
          healthSourceBadges: [...document.querySelectorAll(".healthStrip .healthSource")].filter(el => el.getBoundingClientRect().width > 0).length,
          footnote: document.querySelector(".archFinOps .sectionCaption")?.textContent.replace(/\s+/g, " ").trim() ?? ""
        };
      });
      assert(state.clippedLinks.length === 0, `Architecture connector labels clipped: ${state.clippedLinks.join(", ")}`);
      if (mobile) assert(state.vertical, "Architecture pipeline is not vertical on mobile");
      if (!mobile) assert(state.horizontal, "Architecture pipeline is not horizontal/orthogonal on desktop");
      assert(!state.archOverflow, "Architecture pipeline overflows horizontally");
      assert(state.healthSourceBadges === 0, "Duplicate health source pill remains in architecture card");
      return state;
    }
  });

  if (mobile) {
    const overflow = await documentOverflow(page);
    assert(!overflow.overflow, `Mobile document overflow at end: ${overflow.scrollWidth} > ${overflow.innerWidth}`);
  }
  await context.close();
}

async function run1920Check(browser) {
  const { context, page } = await createSession(browser, 1920, 1080, false);
  await page.goto(url, { waitUntil: "networkidle" });
  await waitLiveReady(page);
  const startConsole = consoleErrors.length;
  const startPageErrors = pageErrors.length;
  const overflow = await documentOverflow(page);
  await selectScenario(page, "ATAL_TUNNEL_BLIZZARD");
  await openNav(page, "Snow Lens");
  await page.locator(".snowLens").waitFor({ timeout: 10000 });
  await openNav(page, "System & Proof");
  await page.locator(".archFinOps").waitFor({ timeout: 10000 });
  await capture(page, "Desktop 1920x1080", {
    slug: "verify-1920-live", label: "1920 verification — Live overview", fullPage: true, mobile: false
  });
  const state = await typeAndLayoutChecks(page);
  assert(!overflow.overflow, `1920 overflow: ${overflow.scrollWidth} > ${overflow.innerWidth}`);
  assert(consoleErrors.length === startConsole && pageErrors.length === startPageErrors, "1920 check produced console/page errors");
  assert(state.enumLeak.length === 0, `1920 enum leak: ${state.enumLeak.join(", ")}`);
  await context.close();
  return state;
}

const browser = await chromium.launch({ executablePath: chromePath, headless: true });
try {
  await runViewport(browser, { width: 1440, height: 900, mobile: false });
  await runViewport(browser, { width: 390, height: 844, mobile: true });
  await run1920Check(browser);
} finally {
  await browser.close();
}

const tapViolations = captures.flatMap(entry => entry.tapTargetViolations.map(item => `${entry.label}: ${item}`));
const overflowEntries = captures.filter(entry => entry.overflow.overflow);
const failures = [];
if (consoleErrors.length) failures.push(`console errors x${consoleErrors.length}`);
if (pageErrors.length) failures.push(`page errors x${pageErrors.length}`);
if (failedRequests.length) failures.push(`failed requests x${failedRequests.length}`);
if (httpErrors.length) failures.push(`http errors x${httpErrors.length}`);
if (overflowEntries.length) failures.push(`horizontal overflow x${overflowEntries.length}`);
if (tapViolations.length) failures.push(`tap target violations x${tapViolations.length}`);

const manifest = {
  generatedAt: new Date().toISOString(),
  url,
  captures: captures.map(({ path, ...rest }) => ({ ...rest, path: path.replace(repoRoot + "\\", "").replace(repoRoot + "/", "") })),
  consoleErrors, pageErrors, failedRequests, httpErrors, tapViolations,
  failures
};
await writeFile(resolve(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log("\n--- Human-craft audit summary ---");
console.log(`captures: ${captures.length}`);
console.log(`console errors: ${consoleErrors.length}; page errors: ${pageErrors.length}; failed requests: ${failedRequests.length}; HTTP>=400: ${httpErrors.length}`);
console.log(`horizontal overflow captures: ${overflowEntries.map(e => e.file).join(", ") || "none"}`);
console.log(`mobile tap target violations: ${tapViolations.length}`);
if (tapViolations.length) console.log(tapViolations.slice(0, 40).map(item => "  - " + item).join("\n"));
if (consoleErrors.length) console.log(consoleErrors.slice(0, 20).map(item => "  console: " + item).join("\n"));
if (pageErrors.length) console.log(pageErrors.slice(0, 20).map(item => "  pageerror: " + item).join("\n"));
if (failures.length) {
  console.error("HUMAN-CRAFT UI AUDIT FAILED: " + failures.join("; "));
  process.exitCode = 1;
} else {
  console.log("HUMAN-CRAFT UI AUDIT PASSED");
}
