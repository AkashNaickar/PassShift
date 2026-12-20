import { spawnSync } from "node:child_process";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync } from "node:fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");
const outDir = resolve(repoRoot, "audit-screens");
const v4 = process.argv.includes("--v4");
const capturePrefix = v4 ? "v4-" : "";
const url = (process.argv.find(arg => arg.startsWith("--url="))?.slice(6))
  ?? process.env.PASSHIFT_URL ?? "http://127.0.0.1:54034/";
const pdfPath = resolve(outDir, v4 ? "passshift-ui-audit-v4.pdf" : "passshift-ui-audit-final.pdf");
const manifestPath = resolve(outDir, v4 ? "manifest-v4.txt" : "manifest.txt");
const tempManifestJson = resolve(outDir, v4 ? ".pages-v4.json" : ".pages.json");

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
if (v4) {
  // v4 mode only replaces v4 outputs; v1/v2/final captures, manifest and PDF stay untouched.
  for (const file of await readdir(outDir)) {
    if (/^v4-.*\.png$/i.test(file) || file === "manifest-v4.txt" || file === "passshift-ui-audit-v4.pdf" || file === ".pages-v4.json") {
      await rm(resolve(outDir, file), { force: true });
    }
  }
} else {
  // Keep the original v1 and v2 PDFs, replace the raw PNGs, manifest and final PDF.
  for (const file of await readdir(outDir)) {
    if (file.endsWith(".png") || file === "manifest.txt" || file === "passshift-ui-audit-final.pdf") {
      await rm(resolve(outDir, file), { force: true });
    }
  }
}

const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];
const httpErrors = [];
const pages = [];
let captureNumber = 0;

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
  await page.route("**/*", route => {
    const target = route.request().url();
    if (target.startsWith(url) || target.startsWith("data:") || target.startsWith("blob:")) return route.continue();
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

function waitReady(page) {
  return page.waitForFunction(() =>
    document.querySelector("#crossing") && !document.querySelector(".windowStepper button[aria-haspopup]")?.disabled
  , { timeout: 20000 });
}

async function mobileOverflow(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    overflow: document.documentElement.scrollWidth > window.innerWidth
  }));
}

async function readPngSize(path) {
  const buffer = await readFile(path);
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

async function capture(page, tracker, { viewportLabel, label, slug, fullPage = false, mobile = false, selector = null }) {
  const startConsole = consoleErrors.length;
  const startPageErrors = pageErrors.length;
  const startFailedRequests = failedRequests.length;
  const startHttpErrors = httpErrors.length;
  if (selector) {
    const target = page.locator(selector).first();
    await target.waitFor({ state: "visible", timeout: 12000 });
    await target.scrollIntoViewIfNeeded();
  }
  await waitSettled(page, tracker);
  const overflow = mobile || v4 ? await mobileOverflow(page) : null;
  captureNumber += 1;
  const number = String(captureNumber).padStart(2, "0");
  const file = `${capturePrefix}${number}-${slug}.png`;
  const path = resolve(outDir, file);
  if (selector) {
    await page.locator(selector).first().screenshot({ path, animations: "disabled", caret: "hide" });
  } else {
    await page.screenshot({ path, fullPage, animations: "disabled", caret: "hide" });
  }
  const size = await readPngSize(path);
  const entry = {
    number,
    label: `${number} | ${viewportLabel} | ${label}`,
    file,
    path,
    width: size.width,
    height: size.height,
    fullPage,
    selector: selector ?? null,
    mobileOverflow: overflow?.overflow ?? null,
    mobileScrollWidth: overflow?.scrollWidth ?? null,
    mobileInnerWidth: overflow?.innerWidth ?? null,
    consoleErrors: consoleErrors.slice(startConsole),
    pageErrors: pageErrors.slice(startPageErrors),
    failedRequests: failedRequests.slice(startFailedRequests),
    httpErrors: httpErrors.slice(startHttpErrors)
  };
  pages.push(entry);
  console.log(`${entry.label} -> ${file} (${size.width}x${size.height})`);
  return entry;
}

// Desktop: 1440 x 900 at 1x device scale.
const desktop = await createSession(1440, 900);
const d = desktop.page;
await d.goto(url, { waitUntil: "networkidle" });
await waitReady(d);
await d.evaluate(() => window.scrollTo(0, 0));
await capture(d, desktop.tracker, {
  viewportLabel: "Desktop 1440px", label: "Live Default — Above the Fold",
  slug: "desktop-live-default-above-the-fold", fullPage: false
});
await capture(d, desktop.tracker, {
  viewportLabel: "Desktop 1440px", label: "Live Default — Full Page",
  slug: "desktop-live-default-full-page", fullPage: true
});

// 03 - Warning / Replay state via unified mode pill.
await d.locator(".modeTrigger").click();
await d.getByRole("menu", { name: "Scenarios" }).waitFor();
await d.getByRole("menuitemradio", { name: /Dec 10 replay/ }).click();
await waitReady(d);
await d.waitForTimeout(300);
const warningState = await d.evaluate(() => ({
  verdict: document.querySelector("#crossing")?.getAttribute("data-verdict"),
  historyButtons: document.querySelectorAll(".historyBar .stops button").length,
  mode: document.querySelector(".modeTrigger")?.textContent?.replace(/\s+/g, " ").trim()
}));
console.log("  state check 03:", JSON.stringify(warningState));
await d.evaluate(() => window.scrollTo(0, 0));
await capture(d, desktop.tracker, {
  viewportLabel: "Desktop 1440px", label: "Replay Warning State — Full Page",
  slug: "desktop-replay-warning-state-full-page", fullPage: true
});

// 04 - 4×4 + flipped direction above the fold.
await d.locator('.vehicleClassSelector .vehicleClassButtons [data-vehicle-class="AWD_4X4_CHAINS"]').click();
await d.getByRole("button", { name: "Swap travel direction" }).click();
await d.waitForTimeout(260);
const flipState = await d.evaluate(() => ({
  route: document.querySelector(".route h1")?.textContent?.replace(/\s+/g, " ").trim(),
  vehicle: document.querySelector(".vehicleClassSelector button[aria-pressed='true']")?.textContent?.replace(/\s+/g, " ").trim()
}));
console.log("  state check 04:", JSON.stringify(flipState));
await d.evaluate(() => window.scrollTo(0, 0));
await capture(d, desktop.tracker, {
  viewportLabel: "Desktop 1440px", label: "4×4 + Flipped Direction — Above the Fold",
  slug: "desktop-4x4-flipped-direction-above-the-fold", fullPage: false
});

// 05 - Consolidated Audit & Proof drawer (receipt + changes + embedded Expedition Log).
const desktopTabBeforeProof = await d.locator('.navTrustBar nav.tabs button[aria-pressed="true"]').getAttribute("aria-label");
await d.locator(".navTrustBar").getByRole("button", { name: "System & Proof", exact: true }).click();
await d.locator(".proofPill").click();
await d.locator(".auditDrawer").waitFor({ timeout: 8000 });
await d.waitForTimeout(300);
const receiptCheck = d.locator(".trustReceiptEmbedded .receiptAction").first();
if (await receiptCheck.count()) {
  await receiptCheck.click();
  await d.locator(".trustReceiptEmbedded [role=status]").last().waitFor({ timeout: 5000 }).catch(() => {});
  await d.waitForTimeout(180);
}
const auditState = await d.evaluate(() => ({
  receipt: document.querySelector(".trustReceiptEmbedded .receiptState")?.textContent?.trim(),
  switches: document.querySelectorAll(".auditDrawer .proof .proofButtons button").length,
  calendarAction: !!document.querySelector(".auditDrawer .auditCalendar button"),
  drawerOverflow: (() => { const el = document.querySelector(".auditDrawer"); return el ? el.scrollWidth > el.clientWidth : null; })()
}));
console.log("  state check 05:", JSON.stringify(auditState));
await capture(d, desktop.tracker, {
  viewportLabel: "Desktop 1440px", label: "Audit & Proof Drawer Open",
  slug: "desktop-audit-proof-drawer-open", fullPage: false
});
await d.getByRole("button", { name: "Close audit and proof" }).click();
if (desktopTabBeforeProof) {
  await d.locator(".navTrustBar").getByRole("button", { name: desktopTabBeforeProof, exact: true }).click();
}

// 06 - Plan return opens the Round-trip planner.
await d.getByRole("button", { name: "Plan return", exact: true }).click();
await d.getByRole("region", { name: "Round-trip planner" }).waitFor({ timeout: 10000 });
await d.waitForTimeout(260);
await capture(d, desktop.tracker, {
  viewportLabel: "Desktop 1440px", label: "Plan Return Open — Full Page",
  slug: "desktop-plan-return-open-full-page", fullPage: true
});

// 07 - Share / WhatsApp modal from hero action row.
await waitReady(d);
await d.locator(".cleanActions").getByRole("button", { name: /Share \/ WhatsApp/ }).click();
await d.locator("dialog.shareDialog[open]").waitFor({ timeout: 8000 });
await d.waitForFunction(() => {
  const area = document.querySelector(".shareDialog textarea");
  return area instanceof HTMLTextAreaElement && area.value.trim().length > 0;
}, { timeout: 8000 });
const sharePreview = await d.locator(".shareDialog textarea").inputValue();
if (!sharePreview.trim()) throw new Error("07 share preview is empty");
console.log("  share preview:", JSON.stringify(sharePreview.replace(/\s+/g, " ").slice(0, 90)));
await capture(d, desktop.tracker, {
  viewportLabel: "Desktop 1440px", label: "Share / WhatsApp Modal Open",
  slug: "desktop-share-whatsapp-modal-open", fullPage: false
});
await d.getByRole("button", { name: "Close share dialog" }).click();

// 08 - Unified forecast mode menu open.
await d.evaluate(() => window.scrollTo(0, 0));
await d.locator(".modeTrigger").click();
await d.getByRole("menu", { name: "Scenarios" }).waitFor();
await capture(d, desktop.tracker, {
  viewportLabel: "Desktop 1440px", label: "Forecast Mode Menu Open",
  slug: "desktop-forecast-mode-menu-open", fullPage: false
});
await d.keyboard.press("Escape");
await d.waitForTimeout(140);

// 09 - Saved trips drawer.
await d.locator(".accountEntry").click();
await d.locator(".accountDrawer").waitFor({ timeout: 8000 });
await capture(d, desktop.tracker, {
  viewportLabel: "Desktop 1440px", label: "Saved Trips Drawer Open",
  slug: "desktop-saved-trips-drawer-open", fullPage: false
});
await d.locator(".accountDrawer .accountClose").click();
await d.waitForTimeout(140);

// 10 - Road access dialog from hero meta chip.
await d.evaluate(() => window.scrollTo(0, 0));
await d.locator(".roadChip").click();
await d.locator("dialog.roadDialog[open]").waitFor({ timeout: 8000 });
await capture(d, desktop.tracker, {
  viewportLabel: "Desktop 1440px", label: "Road Access Dialog Open",
  slug: "desktop-road-access-dialog-open", fullPage: false
});
await d.getByRole("button", { name: "Close road access dialog" }).click();

// 11 - Live Tomorrow, selected round trip and Calendar (.ics) action in Round-trip planner.
await d.locator(".modeReset").click();
await waitReady(d);
await d.getByRole("group", { name: "Live forecast dates" }).locator(".dayCard").nth(1).click();
await waitReady(d);
await d.waitForTimeout(240);
await d.getByRole("navigation", { name: "Crossing tools" }).getByRole("button", { name: "Trip & Map", exact: true }).click();
await d.getByRole("region", { name: "Round-trip planner" }).waitFor({ timeout: 10000 });
await d.getByRole("group", { name: "Daylight crossing slots" }).getByRole("button").nth(1).click();
await d.waitForTimeout(160);
const returnPills = d.locator(".returnPills button");
if (await returnPills.count()) await returnPills.last().click();
await d.locator(".itinerary").waitFor({ timeout: 8000 });
await d.locator(".itinerary").scrollIntoViewIfNeeded();
await d.evaluate(() => document.querySelector(".itinerary")?.scrollIntoView({ block: "start" }));
await d.waitForTimeout(220);
const plannerCopy = await d.evaluate(() => ({
  labels: [...document.querySelectorAll(".plannerConstraints label")].map(el => el.firstChild?.textContent?.trim()),
  tradeoffs: [...document.querySelectorAll(".plannerTrades > div")].map(el => el.textContent?.replace(/\s+/g, " ").trim()),
  calendarDisabled: document.querySelector(".itineraryCalendar")?.hasAttribute("disabled")
}));
console.log("  state check 11:", JSON.stringify(plannerCopy));
await capture(d, desktop.tracker, {
  viewportLabel: "Desktop 1440px", label: "Day-Trip Planner Selected Round Trip + Calendar",
  slug: "desktop-planner-selected-round-trip-calendar", fullPage: false
});
await desktop.context.close();

// Mobile: 390 x 844 at 1x, touch enabled.
const mobile = await createSession(390, 844, true);
const m = mobile.page;
await m.goto(url, { waitUntil: "networkidle" });
await waitReady(m);
await m.evaluate(() => window.scrollTo(0, 0));
await capture(m, mobile.tracker, {
  viewportLabel: "Mobile 390px", label: "Live Default — Above the Fold",
  slug: "mobile-live-default-above-the-fold", fullPage: false, mobile: true
});
await capture(m, mobile.tracker, {
  viewportLabel: "Mobile 390px", label: "Live Default — Full Page",
  slug: "mobile-live-default-full-page", fullPage: true, mobile: true
});
// 14 - Mobile Audit & Proof bottom sheet.
const mobileTabBeforeProof = await m.locator('.navTrustBar nav.tabs button[aria-pressed="true"]').getAttribute("aria-label");
await m.locator(".navTrustBar").getByRole("button", { name: "System & Proof", exact: true }).click();
await m.locator(".proofPill").click();
await m.locator(".auditDrawer").waitFor({ timeout: 8000 });
await m.waitForTimeout(320);
const mobileAudit = await m.evaluate(() => {
  const el = document.querySelector(".auditDrawer");
  return {
    drawerOverflow: el ? el.scrollWidth > el.clientWidth : null,
    pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
    drawerTop: el ? Math.round(el.getBoundingClientRect().top) : null,
    drawerBottom: el ? Math.round(el.getBoundingClientRect().bottom) : null
  };
});
console.log("  state check 14:", JSON.stringify(mobileAudit));
await capture(m, mobile.tracker, {
  viewportLabel: "Mobile 390px", label: "Audit & Proof Drawer Open — Bottom Sheet",
  slug: "mobile-audit-proof-drawer-open", fullPage: false, mobile: true
});

// 15 - Mobile Share / WhatsApp dialog.
await m.getByRole("button", { name: "Close audit and proof" }).click();
await m.locator(".auditDrawer").waitFor({ state: "hidden" });
if (mobileTabBeforeProof) {
  await m.locator(".navTrustBar").getByRole("button", { name: mobileTabBeforeProof, exact: true }).click();
}
await m.locator(".cleanActions").getByRole("button", { name: /Share \/ WhatsApp/ }).click();
await m.locator("dialog.shareDialog[open]").waitFor({ timeout: 8000 });
const initialMobileShare = await m.evaluate(() => {
  const dialog = document.querySelector("dialog.shareDialog[open]");
  const heading = dialog?.querySelector("h2")?.textContent?.trim() ?? "";
  const textarea = dialog?.querySelector("textarea");
  const copyLink = [...(dialog?.querySelectorAll(".overlayActions button") ?? [])]
    .find(button => button.textContent?.includes("Copy link"));
  return {
    heading,
    hasTextarea: !!textarea,
    brief: textarea instanceof HTMLTextAreaElement ? textarea.value.trim() : "",
    copyLinkEnabled: copyLink instanceof HTMLButtonElement && !copyLink.disabled
  };
});
const initialMobileShareOk = initialMobileShare.heading === "Share trip link"
  ? !initialMobileShare.hasTextarea && initialMobileShare.copyLinkEnabled
  : initialMobileShare.hasTextarea && initialMobileShare.brief.length > 0;
console.log("  state check initial mobile share:", JSON.stringify({ ...initialMobileShare, brief: initialMobileShare.brief.slice(0, 60), ok: initialMobileShareOk }));
if (!initialMobileShareOk) throw new Error("Initial mobile share dialog is unavailable: " + JSON.stringify(initialMobileShare));
await m.getByRole("button", { name: "Close share dialog" }).click();
await m.locator("dialog.shareDialog[open]").waitFor({ state: "hidden" });
await m.getByRole("group", { name: "Live forecast dates" }).locator(".dayCard").nth(1).click();
await waitReady(m);
await m.locator(".cleanActions").getByRole("button", { name: /Share \/ WhatsApp/ }).click();
await m.locator("dialog.shareDialog[open]").waitFor({ timeout: 8000 });
await m.waitForFunction(() => {
  const area = document.querySelector(".shareDialog textarea");
  return area instanceof HTMLTextAreaElement && area.value.trim().length > 0;
}, { timeout: 8000 });
const mobileSharePreview = await m.locator(".shareDialog textarea").inputValue();
if (!mobileSharePreview.trim()) throw new Error("15 mobile share preview is empty");
console.log("  mobile share preview:", JSON.stringify(mobileSharePreview.replace(/\s+/g, " ").slice(0, 90)));
await capture(m, mobile.tracker, {
  viewportLabel: "Mobile 390px", label: "Share / WhatsApp Modal Open",
  slug: "mobile-share-whatsapp-modal-open", fullPage: false, mobile: true
});
await m.getByRole("button", { name: "Close share dialog" }).click();
await m.locator("dialog.shareDialog[open]").waitFor({ state: "hidden" });

// 16 - Mobile simulated scenario via unified mode menu (exclude LIVE).
await m.locator(".modeTrigger").click();
await m.getByRole("menu", { name: "Scenarios" }).waitFor();
const mobileScenario = m.locator('.modeMenu [data-scenario]:not([data-scenario="LIVE"])').first();
console.log("  mobile simulated scenario:", await mobileScenario.getAttribute("data-scenario"));
await mobileScenario.click();
await m.locator(".scenarioHero").waitFor({ timeout: 10000 });
await m.evaluate(() => window.scrollTo(0, 0));
await capture(m, mobile.tracker, {
  viewportLabel: "Mobile 390px", label: "Simulated Scenario — Above the Fold",
  slug: "mobile-simulated-scenario-above-the-fold", fullPage: false, mobile: true
});
await mobile.context.close();

// 17 - Desktop 1920 x 1080 default state.
const wide = await createSession(1920, 1080);
const w = wide.page;
await w.goto(url, { waitUntil: "networkidle" });
await waitReady(w);
await w.evaluate(() => window.scrollTo(0, 0));
await capture(w, wide.tracker, {
  viewportLabel: "Desktop 1920px", label: "Live Default — Above the Fold",
  slug: "desktop-1920-live-default-above-the-fold", fullPage: false
});
await wide.context.close();
await browser.close();

if (!pages.length) throw new Error("No screenshots captured; not assembling PDF.");
await writeFile(tempManifestJson, JSON.stringify(pages.map(page => ({ path: page.path, label: page.label })), null, 2));
const assembly = spawnSync("python", [resolve(__dirname, "assemble-ui-audit-pdf.py"), tempManifestJson, pdfPath], { encoding: "utf8" });
await rm(tempManifestJson, { force: true });
if (assembly.status !== 0) {
  process.stderr.write(assembly.stdout ?? "");
  process.stderr.write(assembly.stderr ?? "");
  throw new Error("PDF assembly failed with exit code " + assembly.status);
}
const pdfInfo = JSON.parse(assembly.stdout.trim().split("\n").at(-1));
const pdfStat = await stat(pdfPath);

const errorsLines = [];
for (const page of pages) {
  const details = [];
  if (page.consoleErrors.length) details.push(`console.error x${page.consoleErrors.length}: ${page.consoleErrors.join(" | ")}`);
  if (page.pageErrors.length) details.push(`pageerror x${page.pageErrors.length}: ${page.pageErrors.join(" | ")}`);
  if (page.failedRequests.length) details.push(`failedRequest x${page.failedRequests.length}: ${page.failedRequests.join(" | ")}`);
  if (page.httpErrors.length) details.push(`http>=400 x${page.httpErrors.length}: ${page.httpErrors.join(" | ")}`);
  if (page.mobileOverflow !== null) details.push(`mobileOverflow=${page.mobileOverflow} (scrollWidth=${page.mobileScrollWidth}, innerWidth=${page.mobileInnerWidth})`);
  errorsLines.push(`  ${page.label}: ${details.length ? details.join("; ") : "no errors"}`);
}
const mobilePages = pages.filter(page => page.mobileOverflow !== null);
const mobileOverflowAny = mobilePages.some(page => page.mobileOverflow);

const summaryLines = [
  `PassShift UI Audit ${v4 ? "v4" : "final"} — Capture Summary`,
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
  `Mobile horizontal overflow: ${mobilePages.length ? (mobileOverflowAny ? "YES" : "NO") : "not measured"}`,
  `Mobile checks: ${mobilePages.map(page => `${page.number}:${page.mobileOverflow}`).join(", ")}`,
  "",
  "Pages (exact PDF order):",
  ...pages.map(page => `  ${page.label} | ${page.file} | ${page.width}x${page.height} | ${page.fullPage ? "fullPage" : "viewport"} | console.errors=${page.consoleErrors.length} | pageerrors=${page.pageErrors.length} | failedRequests=${page.failedRequests.length} | httpErrors=${page.httpErrors.length}${page.mobileOverflow !== null ? ` | overflow=${page.mobileOverflow}` : ""}`),
  "",
  "Per-page error detail:",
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
if (consoleErrors.length) failures.push(`console errors x${consoleErrors.length}`);
if (pageErrors.length) failures.push(`page errors x${pageErrors.length}`);
if (failedRequests.length) failures.push(`failed requests x${failedRequests.length}`);
if (httpErrors.length) failures.push(`HTTP >=400 responses x${httpErrors.length}`);
if (mobileOverflowAny) {
  failures.push(`mobile horizontal overflow on captures ${mobilePages.filter(page => page.mobileOverflow).map(page => page.number).join(", ")}`);
}
if (failures.length) throw new Error("UI audit failed: " + failures.join("; "));
