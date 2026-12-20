import { test, expect, type Page } from "@playwright/test";

const NAMED_SCENARIOS = [
  "BLUEBIRD_CLEAR", "FORECAST_WHIPSAW", "ATAL_TUNNEL_BLIZZARD", "BLACK_ICE_MORNING", "NORTH_SOUTH_SPLIT"
] as const;

const VEHICLES = ["2WD_HATCHBACK", "2WD_SUV", "LOCAL_TAXI_4X4", "AWD_4X4_CHAINS"] as const;

async function expectNoHorizontalOverflow(page: Page, label: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth
  }));
  expect(metrics.scrollWidth, `horizontal overflow after ${label}`).toBeLessThanOrEqual(metrics.innerWidth);
}

async function scrollToTop(page: Page) {
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function openModeMenu(page: Page) {
  await page.locator(".modeTrigger").click();
  await expect(page.locator(".modeMenu")).toBeVisible();
}

async function closeModeMenu(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.locator(".modeMenu")).toBeHidden();
}

async function clickScenario(page: Page, id: string) {
  await openModeMenu(page);
  await page.locator(`.modeMenu [data-scenario="${id}"]`).click();
  await expect(page.locator(".modeMenu")).toBeHidden();
  if (id === "LIVE") {
    await page.locator("#crossing.hero").waitFor({ timeout: 15_000 });
  } else {
    await expect(page.locator(".scenarioHero")).toHaveAttribute("data-scenario-id", id);
    await expect(page.locator('.sourceStamp[data-source="SIMULATED_REPLAY"]')).toContainText("Simulated replay");
  }
}

async function openTab(page: Page, name: string) {
  await page.getByRole("navigation", { name: "Crossing tools" }).getByRole("button", { name, exact: true }).click();
}

async function openTripTool(page: Page, name: string) {
  await openTab(page, "Trip & Map");
  const tool = page.locator(".localToolTabs").getByRole("button", { name, exact: true });
  await expect(tool).toBeVisible();
  await tool.click();
}

async function chooseVehicle(page: Page, mobile: boolean, vehicle: string) {
  const selector = page.locator(".route .vehicleClassSelector");
  await expect(selector).toBeVisible();
  if (mobile) {
    const select = selector.locator('select[aria-label="Vehicle profile"]');
    await expect(select).toBeVisible();
    await select.selectOption(vehicle);
    await expect(select).toHaveValue(vehicle);
  } else {
    const button = selector.locator(`[data-vehicle-class="${vehicle}"]`);
    await expect(button).toBeVisible();
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
  }
}

async function installSimulatedUnsupportedHardware(page: Page) {
  await page.addInitScript(() => {
    // Deterministically exercise graceful unsupported / permission-denied branches in CI.
    try {
      Object.defineProperty(Navigator.prototype, "bluetooth", { configurable: true, get: () => undefined });
    } catch { /* ignore */ }
    if (navigator.mediaDevices) {
      try {
        navigator.mediaDevices.getUserMedia = () =>
          Promise.reject(new DOMException("Permission denied by test harness", "NotAllowedError"));
      } catch { /* ignore */ }
    }
  });
}

async function runJourney(page: Page, mobile: boolean) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const externalRequests: string[] = [];
  const configuredBase = process.env.PASSHIFT_URL ?? "http://127.0.0.1:4317/";
  const origin = new URL(configuredBase).origin;

  await installSimulatedUnsupportedHardware(page);
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("request", request => {
    const url = request.url();
    if (!url.startsWith(origin) && !url.startsWith("data:") && !url.startsWith("blob:")) externalRequests.push(url);
  });

  await page.goto("/", { waitUntil: "networkidle" });
  await page.locator("#crossing").waitFor();
  await page.evaluate(() => document.fonts.ready);
  if (mobile) await expectNoHorizontalOverflow(page, "initial load");

  // ------------------------------------------------------------------
  // 1. Scenario replay bar — click every named scenario + LIVE (Phase 1)
  // ------------------------------------------------------------------
  const scenarioMenu = page.locator(".modeMenu");
  await openModeMenu(page);
  await expect(scenarioMenu.locator("[data-scenario]")).toHaveCount(6);
  await expect(scenarioMenu.locator("[role='menuitemradio']:not([data-scenario])")).toHaveCount(2);
  await expect(scenarioMenu.locator("[data-scenario='LIVE']")).toHaveAttribute("aria-checked", "true");
  await closeModeMenu(page);
  for (const id of NAMED_SCENARIOS) {
    await clickScenario(page, id);
    await expect(page.locator(".scenarioHero .scenarioMeta")).toBeVisible();
    if (mobile) await expectNoHorizontalOverflow(page, `scenario ${id}`);
  }
  await clickScenario(page, "LIVE");
  await expect(page.locator(".scenarioHero")).toHaveCount(0);
  await openModeMenu(page);
  await expect(scenarioMenu.locator("[data-scenario='LIVE']")).toHaveAttribute("aria-checked", "true");
  await closeModeMenu(page);
  await scrollToTop(page);

  // ------------------------------------------------------------------
  // 2. Vehicle selector, clearance equivalents, manual checkpoints, trend chart
  // ------------------------------------------------------------------
  await clickScenario(page, "BLACK_ICE_MORNING");
  for (const vehicle of VEHICLES) {
    await chooseVehicle(page, mobile, vehicle);
    await expect(page.locator(".scenarioHero")).toHaveAttribute("data-vehicle-class", vehicle);
  }
  await chooseVehicle(page, mobile, "2WD_HATCHBACK");
  await expect(page.locator(".scenarioHero")).toHaveAttribute("data-verdict", "NO_GO");
  await expect(page.locator(".scenarioHero .clearanceCard")).toContainText("Vehicle clearance");
  await page.getByRole("button", { name: /Hide details/i }).click();
  await expect(page.locator(".scenarioHero .clearanceCard")).toHaveCount(0);
  await page.getByRole("button", { name: /Show details/i }).click();
  await expect(page.locator(".scenarioHero .clearanceCard")).toBeVisible();
  await chooseVehicle(page, mobile, "AWD_4X4_CHAINS");
  await expect(page.locator(".scenarioHero")).toHaveAttribute("data-verdict", "CAUTION");
  await expect(page.locator(".scenarioHero .bestWindowCard > b")).toContainText("IST");
  await expect(page.locator(".scenarioHero .scenarioRange .scenarioMarker[data-checkpoint]")).toHaveCount(6);
  const departureMarker = page.locator(".scenarioHero .scenarioRange .scenarioMarker[data-departure='true']");
  await expect(departureMarker).toHaveCount(1);
  await expect(departureMarker).toHaveAttribute("aria-current", "location");
  await expect(page.locator(".scenarioOverview .riskTable tr.riskRow[data-checkpoint]")).toHaveCount(6);
  await expect(page.locator(".scenarioOverview .riskTable .riskCheckpoint")).toHaveCount(6);
  const northPortalRow = page.locator(".scenarioOverview .riskTable tr.riskRow[data-checkpoint='north_portal']");
  await northPortalRow.locator(".riskCheckpoint").click();
  await expect(page.locator(".scenarioHero .scenarioRange .scenarioMarker[data-checkpoint='north_portal']"))
    .toHaveAttribute("aria-pressed", "true");
  const southPortalMarker = page.locator(".scenarioHero .scenarioRange .scenarioMarker[data-checkpoint='south_portal']");
  await southPortalMarker.click();
  await expect(southPortalMarker).toHaveAttribute("aria-pressed", "true");
  const southPortalRow = page.locator(".scenarioOverview .riskTable tr.riskRow[data-checkpoint='south_portal']");
  await expect(southPortalRow).toHaveAttribute("data-selected", "true");
  await expect(southPortalRow.locator(".riskCheckpoint")).toHaveAttribute("aria-pressed", "true");

  await clickScenario(page, "FORECAST_WHIPSAW");
  await chooseVehicle(page, mobile, "AWD_4X4_CHAINS");
  await expect(page.locator(".scenarioHero")).toHaveAttribute("data-verdict", "NO_GO");
  await expect(page.locator(".trendChart")).toBeVisible();
  await expect(page.locator(".trendCheckpoints button")).toHaveCount(6);
  await page.locator(".trendCheckpoints button", { hasText: "North Portal" }).click();
  await expect(page.locator(".trendChart"), "trend chart should name the selected checkpoint")
    .toHaveAttribute("aria-label", /North Portal/);
  await page.getByRole("slider", { name: "Forecast hour", exact: true }).fill("16");
  await expect(page.locator(".scenarioHourReadout")).toHaveAttribute("data-scrub-hour", "16");
  await expect(page.locator(".scenarioHero .scenarioHourStamp")).toContainText("+16h");
  if (mobile) await expectNoHorizontalOverflow(page, "overview + trend");

  // ------------------------------------------------------------------
  // 3. Trip Simulator — Return-Trip Trap + safe turn-back (Phase 2)
  // ------------------------------------------------------------------
  await openTripTool(page, "Trip Simulator");
  await expect(page.locator(".simulator")).toBeVisible();
  const trapBanner = page.locator(".returnTrapBanner");
  await expect(trapBanner).toHaveAttribute("data-trap", "true");
  await expect(trapBanner).toContainText(/Return-trip trap detected/i);
  await expect(trapBanner).toContainText(/South Portal|North Portal|Sissu/);
  await expect(trapBanner.locator("[data-trap-checkpoint]")).toBeVisible();
  await trapBanner.getByRole("button", { name: /Apply safe turn-back time/i }).click();
  await expect(trapBanner).toHaveAttribute("data-trap", "false");
  await expect(page.locator(".appliedNotice")).toContainText("Safe turn-back applied");
  const firstDwell = await page.locator("output[data-dwell-hours]").getAttribute("data-dwell-hours");
  await page.locator(".simDirection button", { hasText: "Sissu → Manali" }).click();
  await expect(page.locator(".simDirection button", { hasText: "Sissu → Manali" }))
    .toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".simDirection button", { hasText: "Manali → Sissu" }))
    .toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".timelineNode")).toHaveCount(12);
  await expect(page.locator(".exposureCard")).toHaveCount(4);
  await expect(page.locator(".exposureCard[data-exposure='providers']")).toContainText("WHIPSAW");
  await page.locator(".simDirection button", { hasText: "Manali → Sissu" }).click();
  await expect(page.locator(".simDirection button", { hasText: "Manali → Sissu" }))
    .toHaveAttribute("aria-pressed", "true");

  // A second trap on Atal Tunnel Blizzard (fresh simulator defaults).
  await clickScenario(page, "ATAL_TUNNEL_BLIZZARD");
  await openTripTool(page, "Trip Simulator");
  await expect(page.locator(".returnTrapBanner")).toHaveAttribute("data-trap", "true");
  await expect(page.locator(".returnTrapBanner")).toContainText(/CLOSED|NO-GO|Sissu|North Portal|South Portal/);
  await expect(page.locator(".simulator .sectionCaption")).toContainText("Simulated replay");
  await expect(page.locator(".simulator .replayBadge")).toHaveCount(0);
  expect(firstDwell).not.toBe("4");
  if (mobile) await expectNoHorizontalOverflow(page, "trip simulator");

  // ------------------------------------------------------------------
  // 4. Corridor Map + Emergency Sheet + Hazard Report (Phase 3)
  // ------------------------------------------------------------------
  await clickScenario(page, "FORECAST_WHIPSAW");
  await openTripTool(page, "Corridor Map");
  await expect(page.locator(".corridorMapPanel")).toBeVisible();
  await expect(page.locator(".corridorMapSvg")).toBeVisible();
  await expect(page.locator(".mapSegment")).toHaveCount(5);
  await expect(page.locator(".mapCheckpointPin")).toHaveCount(6);
  await expect(page.locator(".elevationPin")).toHaveCount(6);
  const mapBox = await page.locator(".corridorMapSvg").boundingBox();
  expect(mapBox?.width ?? 0).toBeGreaterThan(200);
  expect(mapBox?.height ?? 0).toBeGreaterThan(120);
  await expect(page.locator(".elevationCanvas svg")).toBeVisible();
  await expect(page.locator(".elevationCard")).toHaveAttribute("data-freezing-kind", /level|above|below/);

  await page.locator(".mapCheckpointPin[data-checkpoint='north_portal']").click();
  const sheet = page.locator("dialog.emergencySheet[open]");
  await expect(sheet).toBeVisible();
  await expect(sheet.locator("#emergency-title")).toHaveText("Atal Tunnel North Portal (Teling)");
  await expect(sheet.locator("[data-coordinates]")).toHaveAttribute("data-coordinates", "32.4385,77.1642");
  const contacts = await sheet.locator(".emergencyContacts a").evaluateAll(links =>
    links.map(link => ({ href: link.getAttribute("href"), text: link.textContent?.replace(/\s+/g, " ").trim() })));
  expect(contacts.map(contact => contact.href)).toEqual([
    "tel:112", "tel:100", "tel:108", "tel:1077",
    "tel:01902-225630", "tel:01902-224700", "tel:01900-222226"
  ]);
  const contactsText = contacts.map(contact => contact.text).join(" ");
  expect(contactsText).toContain("Himachal Disaster / DEOC");
  expect(contactsText).toContain("1077");
  expect(contactsText).toContain("SP Lahaul & Spiti (Keylong)");
  expect(contactsText).toContain("01900-222226");
  await expect(sheet.locator(".fuelBlock")).toContainText("Tandi");
  await expect(sheet.locator(".fuelBlock")).toContainText("35 km");

  await sheet.getByRole("button", { name: "Copy Coordinates" }).click();
  await expect(sheet.locator(".emergencyStatus").first()).toContainText("Coordinates copied");
  const copiedCoordinates = await page.evaluate(() => navigator.clipboard.readText());
  expect(copiedCoordinates).toBe("32.4385, 77.1642");
  await sheet.getByRole("button", { name: "Copy SOS template" }).click();
  await expect(sheet.locator(".emergencyStatus").first()).toContainText("SOS message copied");
  const copiedSos = await page.evaluate(() => navigator.clipboard.readText());
  expect(copiedSos).toContain("SOS · PassShift field report");
  expect(copiedSos).toContain("Atal Tunnel North Portal (Teling)");
  expect(copiedSos).toContain("112");

  const hazardCountBefore = Number(await page.locator(".hazardCount").getAttribute("data-hazard-count"));
  await sheet.getByLabel("Hazard type").selectOption("HEAVY_SLUSH");
  await sheet.getByLabel("Hazard note (optional)").fill("E2E slush report near tunnel lip");
  await sheet.getByRole("button", { name: "Submit field report" }).click();
  await expect(sheet.locator(".emergencyStatus.success")).toContainText("Hazard report saved with 6h TTL");
  await expect(page.locator(".hazardCount")).toHaveAttribute("data-hazard-count", String(hazardCountBefore + 1));
  await expect(page.locator(".hazardPin[data-checkpoint='north_portal']")).not.toHaveCount(0);
  await expect(page.locator(".hazardList li").first()).toContainText("Heavy Slush");
  await sheet.getByRole("button", { name: "Close emergency sheet" }).click();
  await expect(page.locator("dialog.emergencySheet[open]")).toHaveCount(0);
  if (mobile) await expectNoHorizontalOverflow(page, "corridor map + emergency sheet");

  // ------------------------------------------------------------------
  // 5. Snow & Visibility Lens — 36h scrubber, canvas frames, Camera AR denial (Phase 4)
  // ------------------------------------------------------------------
  await openTab(page, "Snow Lens");
  await expect(page.locator(".snowLens")).toBeVisible();
  const canvas = page.locator(".lensCanvas");
  await expect(canvas).toHaveAttribute("data-engine", "canvas-60fps");
  await expect.poll(async () => Number(await canvas.getAttribute("data-frames")), { timeout: 4000 }).toBeGreaterThan(0);
  const canvasSize = await canvas.evaluate(element => ({
    width: (element as HTMLCanvasElement).width, height: (element as HTMLCanvasElement).height
  }));
  expect(canvasSize.width).toBeGreaterThan(200);
  expect(canvasSize.height).toBeGreaterThan(200);
  await page.waitForTimeout(350);
  const framesBefore = Number(await canvas.getAttribute("data-frames"));
  await page.waitForTimeout(500);
  const framesAfter = Number(await canvas.getAttribute("data-frames"));
  expect(framesAfter).toBeGreaterThan(framesBefore);

  await page.locator(".lensCheckpoints [data-checkpoint='south_portal']").click();
  await expect(page.locator(".lensCheckpoints [data-checkpoint='south_portal']")).toHaveAttribute("aria-pressed", "true");
  const scrubber = page.getByRole("slider", { name: "Forecast hour scrubber" });
  await scrubber.fill("16");
  await expect(canvas).toHaveAttribute("data-hour", "16");
  await expect(page.locator(".hudCell[data-metric='snowfall']")).toContainText("3.40");
  await expect(page.locator(".hudCell[data-metric='temperature']")).toContainText("−3.4");
  await expect(page.locator(".hudCell[data-metric='wind']")).toContainText("45");
  await expect(page.locator(".hudCell[data-metric='visibility']")).toContainText("125");
  await expect(page.locator(".hudCell[data-metric='verdict']")).toContainText("NO-GO");
  await expect(page.locator(".lensHudMeta [data-metric='freezing']")).toContainText("~2,570 m");
  await expect(page.locator(".hudCell[data-metric='surface']")).toContainText("Packed Snow");
  await expect(page.locator(".lensStage")).toHaveAttribute("data-surface", "PACKED_SNOW");
  const hourBeforePlay = await canvas.getAttribute("data-hour");
  await page.locator(".lensPlay").click();
  await expect(page.locator(".lensPlay")).toHaveAttribute("data-playing", "true");
  await expect.poll(async () => await canvas.getAttribute("data-hour"), { timeout: 4000 }).not.toBe(hourBeforePlay);
  await page.locator(".lensPlay").click();
  await expect(page.locator(".lensPlay")).toHaveAttribute("data-playing", "false");
  await page.locator(".lensSpeed button", { hasText: /^2[×x]$/ }).click();
  await expect(page.locator(".lensSpeed button", { hasText: /^2[×x]$/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Enable Camera AR" }).click();
  await expect(page.locator(".lensStage")).toHaveAttribute("data-camera-state", "unavailable");
  await expect(page.locator(".cameraNotice")).toContainText("Camera unavailable");
  if (mobile) await expectNoHorizontalOverflow(page, "snow lens");

  // ------------------------------------------------------------------
  // 6. Bilingual Copilot + client-state mutation (Phase 5)
  // ------------------------------------------------------------------
  await page.locator(".copilotFab").click();
  const drawer = page.locator(".copilotDrawer");
  await expect(drawer).toBeVisible();
  await expect(drawer.locator(".copilotSamples button")).toHaveCount(4);
  await drawer.getByRole("button", { name: "Log Solang slush hazard" }).click();
  const firstAssistant = drawer.locator(".copilotMsg.assistant[data-verified='true']").first();
  await expect(firstAssistant).toBeVisible({ timeout: 10_000 });
  await expect(firstAssistant).toContainText("Hazard report ready for Solang Valley: Heavy Slush");
  const firstTraceToggle = firstAssistant.locator(".copilotTraceToggle");
  await expect(firstTraceToggle).toHaveAttribute("aria-expanded", "false");
  await firstTraceToggle.click();
  await expect(firstTraceToggle).toHaveAttribute("aria-expanded", "true");
  const firstTrace = firstAssistant.locator(".copilotTrace");
  await expect(firstTrace).toBeVisible();
  await expect(firstTrace.locator(".copilotTraceChecks")).toContainText("Rules checked ✓");
  await expect(firstTrace.locator(".copilotTraceChecks")).toContainText("Numbers verified ✓");
  await expect(firstTrace.locator(".copilotApplied")).toContainText("Checkpoint → Solang");
  await expect(firstTrace.locator(".copilotApplied")).toContainText("Hazard pin → Solang");
  await expect(firstTrace.locator(".copilotAudioRow")).toContainText("S3 cache HIT");

  await drawer.getByRole("button", { name: "हिन्दी" }).click();
  await drawer.getByLabel("Ask the copilot").fill("क्या 4x4 से साउथ पोर्टल जाना सुरक्षित है?");
  await drawer.getByRole("button", { name: "Send question" }).click();
  const secondAssistant = drawer.locator(".copilotMsg.assistant[data-verified='true']").nth(1);
  await expect(secondAssistant).toBeVisible({ timeout: 10_000 });
  await expect(secondAssistant).toContainText(/[\u0900-\u097F]/);
  const secondTraceToggle = secondAssistant.locator(".copilotTraceToggle");
  await expect(secondTraceToggle).toHaveAttribute("aria-expanded", "false");
  await secondTraceToggle.click();
  await expect(secondTraceToggle).toHaveAttribute("aria-expanded", "true");
  const secondTrace = secondAssistant.locator(".copilotTrace");
  await expect(secondTrace).toBeVisible();
  await expect(secondTrace.locator(".copilotTraceChecks")).toContainText("Rules checked ✓");
  await expect(secondTrace.locator(".copilotTraceChecks")).toContainText("Numbers verified ✓");
  await expect(secondTrace.locator(".copilotApplied")).toContainText("Checkpoint → South Portal");
  await expect(secondTrace.locator(".copilotApplied")).toContainText("Vehicle → 4×4 + Chains");
  await expect(secondAssistant).toHaveAttribute("data-source", /DETERMINISTIC/);
  if (mobile) await expectNoHorizontalOverflow(page, "copilot drawer");
  await drawer.getByRole("button", { name: "Close copilot drawer" }).click();
  await expect(drawer).toBeHidden();

  // The logged hazards persist and the state mutation selected South Portal.
  await openTripTool(page, "Corridor Map");
  await expect(page.locator(".corridorMapPanel")).toBeVisible();
  await expect(page.locator(".mapCheckpointPin[data-checkpoint='south_portal']")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".hazardPin[data-checkpoint='solang']").first()).toBeVisible();

  // ------------------------------------------------------------------
  // 7. Field Sensor (BLE unsupported + deterministic simulator) (Phase 6)
  // ------------------------------------------------------------------
  await openTab(page, "Field Sensor");
  const sensor = page.locator(".fieldSensor");
  await expect(sensor).toBeVisible();
  await page.locator(".sensorBleBtn").click();
  await expect(page.locator(".sensorModeNote")).toContainText("Web Bluetooth isn't available");
  await page.locator(".sensorSimBtn").click();
  await expect(sensor).toHaveAttribute("data-sensor-source", "SIMULATED");
  await expect(page.locator(".sensorSourceBadge")).toContainText(/Simulated sensor/i);
  await expect.poll(async () => Number(await sensor.getAttribute("data-reading-count")), { timeout: 8000 })
    .toBeGreaterThanOrEqual(3);
  await expect(sensor).toHaveAttribute("data-squall", "true");
  await expect(page.locator(".squallBanner")).toContainText(/Local squall \/ incoming snow front/i);
  const delta = Number(await page.locator("[data-sensor-metric='delta']").getAttribute("data-model-delta-c"));
  expect(delta).toBeLessThan(-1.5);
  const latestTemp = await page.locator("[data-latest-temp]").getAttribute("data-latest-temp");
  expect(Number(latestTemp)).toBeLessThan(0);
  const chartPoints = Number(await page.locator(".sensorChart[data-chart='temperature']").getAttribute("data-points"));
  expect(chartPoints).toBeGreaterThanOrEqual(3);
  const pressurePoints = Number(await page.locator(".sensorChart[data-chart='pressure']").getAttribute("data-points"));
  expect(pressurePoints).toBeGreaterThanOrEqual(3);
  await page.locator(".sensorSimBtn").click();
  await expect(page.locator(".sensorSimBtn")).toContainText("Simulate car sensor");
  if (mobile) await expectNoHorizontalOverflow(page, "field sensor");

  // ------------------------------------------------------------------
  // 8. System details walkthrough + status strip (Phase 7)
  // ------------------------------------------------------------------
  await openTab(page, "System & Proof");
  const arch = page.locator(".archFinOps");
  await expect(arch).toBeVisible();
  await expect(page.locator(".archNode")).toHaveCount(12);
  await expect(page.locator(".healthStrip")).toHaveAttribute("data-health-source", "LOCAL_FIXTURE");
  await expect(page.locator(".healthStrip")).toHaveAttribute("data-degraded", "false");
  await expect(page.locator(".healthCell[data-metric='kill-switches']")).toContainText("3 / 3 enabled");
  await expect(page.locator(".healthCell[data-metric='idle-cost']")).toContainText("$0.34");
  await expect(page.locator(".costRow[data-cost-service]")).toHaveCount(7);
  await expect(page.locator(".healthCell[data-metric='last-ingest']")).toContainText("PUBLISHED");
  await page.locator(".archDiagramWrap").evaluate(element => {
    window.scrollTo(0, element.getBoundingClientRect().top + window.scrollY - 130);
  });

  const nodes = page.locator(".archNode");
  const nodeCount = await nodes.count();
  for (let index = 0; index < nodeCount; index++) {
    const node = nodes.nth(index);
    const layer = await node.getAttribute("data-layer");
    const nodeId = await node.getAttribute("data-node");
    await node.click();
    await expect(arch).toHaveAttribute("data-active-layer", layer ?? "");
    await expect(page.locator(`.archNode[data-node="${nodeId}"]`)).toHaveAttribute("aria-pressed", "true");
  }
  await page.locator(".archStepDots [data-step='edge']").click();
  await expect(arch).toHaveAttribute("data-active-layer", "edge");
  await page.getByRole("button", { name: "Next architecture step" }).click();
  await expect(arch).toHaveAttribute("data-active-layer", "schedule");
  await page.getByRole("button", { name: "Previous architecture step" }).click();
  await expect(arch).toHaveAttribute("data-active-layer", "edge");
  await page.locator(".archAuto").click();
  await expect(page.locator(".archAuto")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => await arch.getAttribute("data-active-layer"), { timeout: 6000 }).toBe("schedule");
  await page.locator(".archAuto").click();
  await expect(page.locator(".archAuto")).toHaveAttribute("aria-pressed", "false");
  if (mobile) await expectNoHorizontalOverflow(page, "architecture & finops");

  // ------------------------------------------------------------------
  // Final guards
  // ------------------------------------------------------------------
  await scrollToTop(page);
  expect(pageErrors, "uncaught page errors").toEqual([]);
  expect(consoleErrors, "console errors").toEqual([]);
  expect(externalRequests, "external network requests").toEqual([]);
  if (mobile) await expectNoHorizontalOverflow(page, "journey end");
}

test.describe("desktop 1440×900 · PassShift 100X journey", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test("scenario bar, vehicle selector, trip trap, map, lens, copilot, BLE sensor and FinOps", async ({ page }) => {
    await runJourney(page, false);
  });
});

test.describe("mobile 390×844 · PassShift 100X journey", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("same full journey with zero console errors and no horizontal overflow", async ({ page }) => {
    await runJourney(page, true);
  });
});

test.describe("mobile 390×844 · PassShift proof regression", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("Dec 10 replay proof fits viewport and shows fence and 429 stale LKG evidence", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.locator("#crossing").waitFor();
    await page.evaluate(() => document.fonts.ready);

    await page.locator(".modeTrigger").click();
    const modeMenu = page.locator(".modeMenu");
    await expect(modeMenu).toBeVisible();
    const dec10Replay = modeMenu.getByRole("menuitemradio", { name: /Dec(?:ember)?\s*10|10\s*Dec(?:ember)?/i });
    await expect(dec10Replay).toHaveCount(1);
    await dec10Replay.click();
    await expect(modeMenu).toBeHidden();

    const windowStepperButton = page.locator(".windowStepper button[aria-haspopup]").first();
    await expect(windowStepperButton).toBeVisible({ timeout: 15_000 });
    await expect(windowStepperButton).toBeEnabled({ timeout: 20_000 });

    await page.locator(".navTrustBar").getByRole("button", { name: "System & Proof", exact: true }).click();
    await page.locator(".proofPill").click();
    const proof = page.locator(".proof").first();
    await expect(proof).toBeVisible();

    const auditBody = page.locator(".auditBody").first();
    await expect(auditBody).toBeVisible();
    const auditMetrics = await auditBody.evaluate(element => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth
    }));
    expect(auditMetrics.scrollWidth, "auditBody horizontal scroll width").toBeLessThanOrEqual(auditMetrics.clientWidth + 1);

    const trustReceipt = page.locator(".trustReceiptEmbedded").first();
    await expect(trustReceipt).toBeVisible();
    const copyButtons = trustReceipt.getByRole("button", { name: /copy/i });
    await expect(copyButtons.first()).toBeVisible();
    expect(await copyButtons.count()).toBeGreaterThan(0);
    const copyBounds = await copyButtons.evaluateAll(buttons => buttons.map(button => {
      const rect = button.getBoundingClientRect();
      return {
        label: (button.getAttribute("aria-label") ?? button.textContent ?? "").replace(/\s+/g, " ").trim(),
        left: rect.left,
        right: rect.right,
        width: rect.width
      };
    }));
    const viewportWidth = await page.evaluate(() => window.innerWidth);
    for (const bounds of copyBounds) {
      expect(bounds.width, `copy button "${bounds.label}" should be rendered`).toBeGreaterThan(0);
      expect(bounds.left, `copy button "${bounds.label}" left edge`).toBeGreaterThanOrEqual(-0.5);
      expect(bounds.right, `copy button "${bounds.label}" right edge`).toBeLessThanOrEqual(viewportWidth + 0.5);
    }

    const fenceButton = proof.getByRole("button", { name: "Test out-of-order run", exact: true });
    await expect(fenceButton).toBeEnabled({ timeout: 15_000 });
    await fenceButton.click();

    const predicateDiff = page.locator(".predicateDiff");
    await expect(predicateDiff).toBeVisible({ timeout: 20_000 });
    await expect(predicateDiff.locator(".predicateStamp")).toContainText("HEAD HELD");
    await expect(fenceButton).toBeEnabled({ timeout: 20_000 });

    const publishedHead = proof.locator(".metadata").first();
    await expect(publishedHead).toContainText("Published Head");
    const publishedHeadArn = publishedHead.locator(".headArn").first();
    await expect(publishedHeadArn).toBeVisible();
    const retainedHeadText = (await publishedHeadArn.innerText()).trim();
    expect(retainedHeadText).not.toContain("Awaiting publication");

    const faultButton = proof.getByRole("button", { name: "Inject upstream 429 fault", exact: true });
    await expect(faultButton).toBeEnabled({ timeout: 15_000 });
    await faultButton.click();

    const failedStamp = proof.locator(".proofStamp").filter({ hasText: "429 FAILED" });
    await expect(failedStamp.first()).toBeVisible({ timeout: 20_000 });
    await expect(faultButton).toBeEnabled({ timeout: 20_000 });
    const hero = page.locator(".hero").first();
    await expect(hero).toBeVisible();
    await expect(hero).toContainText(/stale/i, { timeout: 15_000 });

    await expect(publishedHead).toContainText("Published Head");
    await expect(publishedHeadArn).toBeVisible();
    await expect(publishedHeadArn).toHaveText(retainedHeadText);
  });
});

test.describe("desktop 1440x900 · PassShift live Copilot regression", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("live Copilot uses the published forecast context, hides scenario-only tools and keeps fixture watch honest", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    await page.locator("#crossing").waitFor();
    await page.evaluate(() => document.fonts.ready);

    const toolsNav = page.getByRole("navigation", { name: "Crossing tools" });
    await expect(toolsNav.getByRole("button")).toHaveText(["Overview", "Trip & Map", "System & Proof"]);
    await expect(toolsNav.getByRole("button", { name: "Snow Lens", exact: true })).toHaveCount(0);
    await expect(toolsNav.getByRole("button", { name: "Field Sensor", exact: true })).toHaveCount(0);

    await toolsNav.getByRole("button", { name: "Trip & Map", exact: true }).click();
    await expect(page.locator(".localToolTabs").getByRole("button")).toHaveText(["Trip planner", "Driver brief"]);
    await expect(page.locator(".localToolTabs").getByRole("button", { name: "Corridor Map", exact: true })).toHaveCount(0);

    await page.locator(".copilotFab").click();
    const drawer = page.locator(".copilotDrawer");
    await expect(drawer).toBeVisible();
    const head = drawer.locator(".copilotHead");
    await expect(head).toContainText("Live forecast");
    await expect(head).not.toContainText("Whipsaw");

    await drawer.getByRole("button", { name: "Hatchback to South Portal?", exact: true }).click();
    const assistant = drawer.locator(".copilotMsg.assistant[data-verified='true']").first();
    await expect(assistant).toBeVisible({ timeout: 10_000 });
    await expect(assistant).toContainText("Visibility not reported in live snapshot.");
    await expect(assistant).not.toContainText("WHIPSAW");
    const traceToggle = assistant.locator(".copilotTraceToggle");
    await expect(traceToggle).toHaveAttribute("aria-expanded", "false");
    await traceToggle.click();
    const trace = assistant.locator(".copilotTrace");
    await expect(trace).toBeVisible();
    await expect(trace.locator(".copilotDetected")).toContainText("check crossing");
    await expect(trace.locator(".copilotSource")).toContainText("Rule-based fallback");
    await drawer.getByRole("button", { name: "Close copilot drawer" }).click();
    await expect(drawer).toBeHidden();

    await page.locator(".accountEntry").click();
    await page.getByRole("button", { name: "Manage email watch" }).click();
    await page.locator("dialog[open] input[type=email]").fill("live-audit@example.com");
    await page.locator("dialog[open] input[name=consent]").check();
    await page.locator("dialog[open] button", { hasText: "Watch my trip" }).click();
    await expect(page.locator("dialog[open] p[role=status]")).toContainText(
      "Local fixture: watch request recorded. No email or SNS confirmation was sent."
    );
  });
});
