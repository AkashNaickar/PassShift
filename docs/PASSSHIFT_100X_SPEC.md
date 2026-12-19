# PASSSHIFT 100X PRODUCTION ENGINEERING MASTER SPEC

You are a Principal Full-Stack & AWS Cloud Engineer operating autonomously on the **PassShift** repository (Manali–Sissu / Atal Tunnel snowfall-forecast comparison platform on AWS). Your mission is to upgrade PassShift from a forecast comparison tool into a production-grade, judge-proof, 100x mountain weather & crossing intelligence platform.

## 0. PRIME DIRECTIVES & ANTI-DRIFT RULES (NON-NEGOTIABLE)

1. **Inspect Before Editing:** Before writing a single line of code, inspect the entire repository tree, `package.json`, backend infrastructure (SAM/CDK/Serverless/Terraform/Lambda handlers), DynamoDB schemas, Step Functions definitions, existing Replay/Live logic, and existing Playwright tests. Document the exact existing architecture in `PROGRESS.md`.
2. **Zero Regressions:** Do NOT break existing Live forecast fetching, Replay flip/whipsaw runs, 429 fault-handling, out-of-order rejection, or existing AWS API Gateway / Step Functions / DynamoDB / S3 / Polly integrations. Every existing test must continue to pass.
3. **Deterministic Truth First:** Never let an LLM invent weather numbers, road statuses, or safety verdicts. All verdicts, crossing windows, return-trip traps, and clearance equivalents MUST be computed by pure, unit-tested deterministic TypeScript/Python functions.
4. **No Fake "Live" Data:** Simulated/replay modes (Historical Scenarios, Simulated ESP32 Car Sensor) must be explicitly labeled with clear UI badges (`REPLAY`, `SIMULATED SENSOR`). Never disguise mock data as live API data.
5. **Visual Bar:** Maintain a cohesive, high-craft winter-alpine UI (inspired by Apple Weather & Flighty): crisp typography, tabular numerals (`font-variant-numeric: tabular-nums`), high-contrast severity pills, smooth micro-interactions, zero layout shift, and full responsiveness from `375px` mobile to `1440px+` desktop.
6. **Persistent State Ledger (`PROGRESS.md`):** Create and maintain `PROGRESS.md` in the repo root. After completing EVERY phase, run typecheck, unit tests, production build, and Playwright checks, then update `PROGRESS.md` with exact files changed, commands run, and verification results before moving to the next phase.
7. **Self-Healing Loop:** If any build, lint, typecheck, or test fails, diagnose the root cause from the exact error output, fix it, and re-run until green. Do NOT move to the next phase with failing checks or `TODO` stubs.

---

## 1. SHARED DOMAIN CONSTANTS & DETERMINISTIC ENGINE (`src/domain/` + backend shared module)

Create a single source of truth shared (or mirrored with identical test vectors) across frontend and backend:

### 1.1 Corridor Checkpoints (Verified Real-World Constants)
- `manali`: **Manali (Mall / Bahang)** — `32.2432, 77.1892`, Elevation `2,050m`, Km `0`, Last major fuel & chain rental hub.
- `solang`: **Solang Valley** — `32.3161, 77.1573`, Elevation `2,560m`, Km `13` (~12 km south of South Portal).
- `dhundi`: **Dhundi** — `32.3578, 77.1297`, Elevation `2,840m`, Km `21` (steep avalanche/black-ice approach).
- `south_portal`: **Atal Tunnel South Portal** — `32.3642, 77.1331`, Elevation `3,060m`, Km `25` (tunnel entry; 9.02 km single-tube tunnel under Pir Panjal).
- `north_portal`: **Atal Tunnel North Portal (Teling)** — `32.4385, 77.1642`, Elevation `3,071m`, Km `34` (microclimate shock zone: Lahaul side often differs sharply from Kullu side).
- `sissu`: **Sissu Village** — `32.4774, 77.1290`, Elevation `3,120m`, Km `40` (~5 km past North Portal; nearest fuel on Lahaul side is Tandi, ~35 km past North Portal).

### 1.2 Vehicle Profiles & Deterministic Clearance Matrix
Implement 4 vehicle profiles with exact deterministic thresholds:
- `2WD_HATCHBACK` (e.g., Alto/Swift): `maxSnowCm: 4`, `blackIceSafe: false`, `maxWindKmh: 45`, `clearanceLabel: "Bumper-deep above 10 cm; unsafe on packed snow/ice"`
- `2WD_SUV` (e.g., Creta/Scorpio 2WD): `maxSnowCm: 8`, `blackIceSafe: false`, `maxWindKmh: 55`, `clearanceLabel: "High clearance but zero front traction on black ice"`
- `LOCAL_TAXI_4X4` (e.g., Bolero/Gypsy w/ local driver): `maxSnowCm: 18`, `blackIceSafe: true` (with chains), `maxWindKmh: 65`, `clearanceLabel: "Recommended winter standard; chains required >8 cm"`
- `AWD_4X4_CHAINS` (4×4 + Snow Chains): `maxSnowCm: 25`, `blackIceSafe: true`, `maxWindKmh: 70`, `clearanceLabel: "Capable until BRO/Police portal closure (>25 cm or whiteout)"`

### 1.3 Deterministic Verdict, Black-Ice & Equivalent Calculators
Implement pure functions in `src/domain/rules.ts` (and mirror in backend Lambda):
1. **`evaluateCheckpointRisk(forecast, vehicleProfile)`**:
   - Computes `status`: `'GO' | 'CAUTION' | 'NO_GO' | 'CLOSED_LIKELY'`.
   - Computes `blackIceRisk`: `'LOW' | 'MODERATE' | 'HIGH'` (triggers `HIGH` when `tempC <= 1.0 && tempC >= -6.0` AND `(recentSnow24hCm > 0 || humidityPct >= 75 || dewPointSpread <= 2.0)` — even if active snowfall is `0 cm`).
   - Computes `providerSpreadScore`: quantifies disagreement between upstream forecast providers (`AGREE`, `DIVERGENT`, `WHIPSAW`).
   - Computes `humanEquivalent`: concrete physical translation of the forecast (e.g., `"14 cm fresh snow = wheel-hub deep for hatchbacks; 4×4 + chains mandatory"` or `"0 cm snow, -3.5°C after melt = mirror-slick black ice at Dhundi curves"`).
2. **`computeBestCrossingWindow(hourlyCorridorForecast, vehicleProfile)`**:
   - Scans the next 24–36 hours across all corridor checkpoints.
   - Identifies the longest contiguous window where the worst checkpoint on the corridor is `GO` (or `CAUTION` if no `GO` exists).
   - Returns `{ startIso, endIso, confidence, headline, reason, worstCheckpoint }`.
3. **`simulateRoundTrip(hourlyCorridorForecast, params: { departureHourOffset, dwellHours, vehicleProfile, direction: 'MANALI_TO_SISSU' | 'SISSU_TO_MANALI' })`**:
   - Models transit duration across the 6 checkpoints (~15–20 min per leg segment, 15 min through Atal Tunnel).
   - Evaluates outbound leg hour-by-hour and return leg hour-by-hour.
   - Detects **`RETURN_TRIP_TRAP`**: triggers `true` when outbound worst status is `GO` or `CAUTION`, but return leg crosses into `NO_GO` or `CLOSED_LIKELY` at any checkpoint (especially North Portal / Dhundi).
   - Outputs `recommendedTurnbackTimeIso` (latest safe departure from Sissu before return leg degrades).

---

## 2. PHASE 1 — NAMED HISTORICAL SCENARIO REPLAY BAR & VEHICLE-AWARE VERDICTS

Upgrade the existing Replay UX into an instant, zero-friction top control bar (works without login):
1. **Top Scenario Pill Bar** (always visible, sticky/compact):
   - `LIVE` (real AWS API data with last-updated timestamp & cache freshness badge)
   - `Bluebird Clear` (archived clear winter baseline across all checkpoints)
   - `Forecast Whipsaw` (archived run showing sudden provider flip between runs)
   - `Atal Tunnel Blizzard` (extreme heavy snow >28 cm at portals + red BRO/Police closure advisory banner)
   - `Black Ice Morning` (0 cm active snow, -4°C overnight refreeze after afternoon melt — demonstrates hidden hazard)
   - `North/South Split` (dry/clear in Manali & Solang, heavy whiteout immediately exiting North Portal into Sissu)
2. **Hero "Best Crossing Window" & Vehicle Selector Card**:
   - Place a segmented vehicle selector (`2WD Hatchback`, `2WD SUV`, `4×4 + Chains`, `Local 4×4 Taxi`) directly in the hero header.
   - Switching vehicles MUST immediately recompute and animate:
     - Top verdict banner (`GO` / `CAUTION` / `NO-GO`)
     - Best Crossing Window time range
     - Human-scale Vehicle Clearance Equivalent (with a toggle for "Show Clearance Equivalents")
     - Individual checkpoint badges along the corridor.
3. **Historical 48-Hour Trend Sparkline**:
   - Add a compact 48-hour lookback + 36-hour forward chart (snowfall cm/hr + temperature °C + freezing line at `0°C`) per checkpoint so users see whether snow is accumulating or melting/refreezing.

**Phase 1 Verification Gate:** Unit tests for all 4 vehicles × 5 scenarios, verifying `Black Ice Morning` flags `NO_GO` for `2WD_HATCHBACK` even at `0 cm` snow. Playwright test clicking every scenario pill and vehicle toggle with zero console errors.

---

## 3. PHASE 2 — ROUND-TRIP EXPOSURE & RETURN-TRAP SIMULATOR

Add a dedicated **"Trip Simulator"** tab/panel (modeled after exposure-timeline tracking):
1. **Controls:**
   - Direction toggle: `Manali → Sissu (Round Trip)` or `Sissu → Manali (Round Trip)`
   - Departure time slider (next 24h in 30-min increments)
   - Dwell time in destination (`1h`, `2h`, `4h`, `6h`, `Overnight`)
   - Active vehicle profile (synced with global vehicle selector)
2. **Visual Timeline Output:**
   - Dual-leg horizontal timeline (Outbound Leg → Dwell Block → Return Leg) with each checkpoint colored by risk (`GO` emerald, `CAUTION` amber, `NO_GO` crimson).
   - **Return-Trip Trap Alert Banner:** When `RETURN_TRIP_TRAP === true`, display a high-contrast warning card naming the exact checkpoint and hour where the return closes, plus a 1-click **"Apply Safe Turn-Back Time"** button that adjusts the dwell slider to keep the return leg safe.
   - **Net Corridor Exposure Summary:** Peak snowfall rate encountered, lowest temperature encountered, black-ice exposure minutes, and provider disagreement risk across the trip window.

**Phase 2 Verification Gate:** Unit tests verifying `simulateRoundTrip` detects asymmetric return traps and calculates valid `recommendedTurnbackTimeIso`. Playwright test verifying slider interaction triggers the Return-Trip Trap banner on the `Forecast Whipsaw` / `Atal Tunnel Blizzard` scenarios.

---

## 4. PHASE 3 — INTERACTIVE CORRIDOR MAP, ELEVATION PROFILE & MOUNTAIN EMERGENCY SHEET

Add an interactive **"Corridor Map"** tab/section:
1. **Interactive Route Map + Synced Elevation Profile:**
   - Render the Manali → Solang → Dhundi → South Portal → Atal Tunnel (dashed underground 9.02 km segment) → North Portal → Sissu corridor using Leaflet/MapLibre (with dark alpine tiles + clean SVG fallback if tiles are blocked/offline so it NEVER renders a blank gray box).
   - Color-code each road segment dynamically by current/scrubbed severity.
   - Below the map, render an **Interactive Elevation Profile** (`2,050m` → `3,120m`) with the `0°C` freezing-level line overlaid. Hovering or clicking any checkpoint highlights it on both the map and elevation graph.
2. **One-Tap Mountain Emergency & Field Sheet (Modal/Drawer):**
   - Clicking any checkpoint or the top-right **"Emergency & Report"** button opens a crisp utility sheet containing:
     - Exact GPS coordinates of selected checkpoint with 1-click **Copy Coordinates** button.
     - Verified official emergency contacts (`tel:` links on mobile):
       - **National Emergency:** `112` / **Police:** `100` / **Ambulance:** `108`
       - **Himachal Disaster / DEOC:** `1077`
       - **Kullu District Emergency Ops (DEOC):** `01902-225630`
       - **SP Kullu:** `01902-224700`
       - **SP Lahaul & Spiti (Keylong):** `01900-222226`
     - **Fuel & Shelter Reality Check:** Explicitly warn that after Manali, the next fuel station on the Lahaul side is **Tandi (~35 km past North Portal)**.
     - **Pre-Formatted Authority / SOS Copy Template:** One-click button to copy a structured SMS/WhatsApp message containing checkpoint name, GPS, active weather severity, and vehicle type.
3. **Crowdsourced Field Hazard Reporting (DynamoDB + TTL):**
   - Allow drivers to submit a structured report (`Black Ice`, `Heavy Slush`, `Whiteout`, `Tunnel Queue / Closure`, `Landslide / Rockfall`) tagged to a checkpoint.
   - Backend Lambda validates payload, enforces IP/rate-limit cap, writes to DynamoDB with a 6-hour TTL, and displays recent reports as pins on the map (with graceful local fallback in Replay mode).

**Phase 3 Verification Gate:** Playwright test verifying map renders without blank tiles/errors, clicking a checkpoint opens the Emergency Sheet with verified numbers, copy-to-clipboard works, and submitting a field report renders a new hazard pin on the map.

---

## 5. PHASE 4 — SNOW & VISIBILITY LENS (36-HOUR INTERACTIVE SCRUBBER + AR MODE)

Build a visual **"Snow & Visibility Lens"** tab/module that makes forecast numbers immediately visceral:
1. **60fps HTML5 Canvas Weather Renderer:**
   - Renders real-time particle physics driven directly by the selected checkpoint's forecast at the scrubbed hour:
     - **Snowfall rate (`cm/hr`)** → particle density, flake size distribution, and depth layering.
     - **Wind speed (`km/h`)** → horizontal drift angle and gust turbulence.
     - **Visibility (`m`)** → dynamic volumetric fog/whiteout opacity (e.g., `1000m` crisp alpine peaks → `40m` near-total whiteout).
     - **Road Surface Shader/Strip** → bottom road-surface indicator transitioning visually between `Dry Asphalt`, `Wet Slush`, `Packed Snow`, and `Glazed Black Ice`.
2. **36-Hour Time Scrubber & Playback:**
   - Smooth range slider (`+0h` to `+36h`) with Play/Pause button (`1x` / `2x` speed) and checkpoint selector.
   - HUD overlay shows live tabular readouts: Snowfall cm/hr, Temp °C, Wind km/h, Visibility m, Vehicle Verdict badge, and Freezing Level.
3. **Optional Camera AR Mode:**
   - Add an **"Enable Camera AR"** toggle using `navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })` that composites the Canvas snow/visibility particles directly over the live camera feed.
   - If camera permission is denied or unavailable (desktop/headless Playwright), stay seamlessly on the procedural Himalayan mountain-road backdrop with a clean, non-blocking status pill.

**Phase 4 Verification Gate:** Playwright test scrubbing the 36-hour slider, verifying HUD readouts update deterministically, Canvas renders non-zero dimensions with active animation frames, and Camera AR gracefully handles denied permissions without errors.

---

## 6. PHASE 5 — BILINGUAL HINDI/ENGLISH VOICE COPILOT (RULES + BEDROCK GUARDRAILS + NUMERIC VERIFIER + POLLY)

Upgrade PassShift's existing Amazon Polly integration into a **Voice & Chat Copilot that can both answer questions and mutate app state**:

### 6.1 Strict 4-Stage Backend Pipeline (`POST /api/copilot`)
1. **Stage 1 — Intent Parser & Deterministic Rule Engine (Zero LLM):**
   - Parse user query (English, Hindi Devanagari, or Hinglish/Romanagari like *"Kya main kal subah Alto se Sissu ja sakta hoon?"* or *"Solang mein heavy slush hai, log kar do"*).
   - Extract structured intent:
     - `CHECK_CROSSING` (vehicle, time, checkpoint)
     - `FIND_BEST_WINDOW` (vehicle)
     - `LOG_HAZARD_REPORT` (checkpoint, hazardType) → **actually writes/returns a state mutation action so the UI logs the pin immediately!**
     - `EMERGENCY_INFO` (checkpoint)
   - Run the deterministic rules from Section 1 to compute an exact `groundTruth` JSON object containing all authoritative numbers, verdicts, and timestamps.
2. **Stage 2 — Natural Phrasing via AWS Bedrock (Behind Guardrails):**
   - Pass ONLY the `groundTruth` JSON + user's language (`en-IN` or `hi-IN`) to Amazon Bedrock (using configured `BEDROCK_MODEL_ID` and `BEDROCK_GUARDRAIL_ID` / `BEDROCK_GUARDRAIL_VERSION` env vars) with a strict system prompt: *"Phrase this groundTruth naturally in 2–3 spoken sentences. Do NOT invent, round differently, or alter any number, checkpoint, or verdict."*
   - **Graceful Fallback:** If Bedrock is unavailable, rate-limited, or SSM kill-switch is active, automatically use deterministic bilingual templates (English & Hindi) so the copilot NEVER breaks.
3. **Stage 3 — Post-LLM Numeric & Verdict Verifier (Mandatory Safety Gate):**
   - Implement `verifyCopilotOutput(llmText, groundTruth)`:
     - Extract every numeric token from `llmText`.
     - Verify every number exists in the allowed set derived from `groundTruth` (temperatures, snow cm, hours, elevations, emergency numbers).
     - Verify the verdict polarity was not inverted (e.g., `groundTruth.status === 'NO_GO'` cannot produce phrasing containing unnegated `"safe to drive"`).
     - If verification fails, discard `llmText`, log a CloudWatch metric `CopilotVerificationFallback`, and return the deterministic template instead. Return `verified: true` + `source: 'BEDROCK_VERIFIED' | 'DETERMINISTIC_FALLBACK'` in the API response so the UI can show a **"Numbers Verified"** badge.
4. **Stage 4 — Bilingual Amazon Polly Synthesis + S3 Cache:**
   - Use Amazon Polly bilingual voice:
     - Default in `ap-south-1` (Mumbai): `VoiceId: "Kajal"`, `Engine: "neural"`, `LanguageCode: "hi-IN"` or `"en-IN"` (switches seamlessly between Hindi and Indian English).
     - Optional env override for regions supporting Generative Hindi (`ap-southeast-1`, `us-east-1`): `VoiceId: "Kiara"` or `"Arjun"`, `Engine: "generative"`.
   - Hash `(voiceId + engine + verifiedText)` with SHA-256 and check S3 audio cache before calling Polly to minimize latency and cost.

### 6.2 Frontend Voice UI
- Floating/docked **Copilot Drawer** with:
  - Push-to-talk mic button (Web Speech API supporting `en-IN` and `hi-IN` toggle) + text input box + 4 one-tap sample prompts (2 English, 2 Hinglish, including 1 state-mutating hazard log command).
  - Auto-plays Polly audio response with waveform/playing indicator and replay button.
  - Displays a **"Deterministic Rules ✓ | Numbers Verified ✓"** provenance pill on every response.
  - Executes returned `clientActions` (e.g., switching vehicle selector, jumping to a checkpoint, or adding a logged hazard marker to the map).

**Phase 5 Verification Gate:** Unit tests for `verifyCopilotOutput` proving hallucinated numbers or flipped verdicts are caught and replaced by deterministic templates. API integration test confirming `LOG_HAZARD_REPORT` returns a state mutation action and updates the UI.

---

## 7. PHASE 6 — WEB BLUETOOTH LIVE GROUND-TRUTH SENSOR (ESP32 HOOK + SIMULATOR)

Add a **"Field Sensor (BLE)"** card/drawer allowing hyperlocal ground-truth comparison against cloud forecasts:
1. **Real Web Bluetooth Client (`src/services/bleSensor.ts`):**
   - Uses `navigator.bluetooth.requestDevice` filtering on standard GATT Environmental Sensing Service (`0x181A`) with optional custom PassShift service UUID fallback.
   - Reads/subscribes to:
     - Temperature (`0x2A6E`, int16 / 100 °C)
     - Humidity (`0x2A6F`, uint16 / 100 %)
     - Barometric Pressure (`0x2A6D`, uint32 / 10 Pa → hPa)
   - Include an ESP32 Arduino/PlatformIO reference sketch in `hardware/esp32_passshift_ble.ino` so anyone with an ESP32 + BME280 can flash and pair immediately.
2. **Built-In "Simulate Live Car Sensor" Mode (For Judges Without Hardware):**
   - One-click toggle that streams realistic 1 Hz telemetry for a selected checkpoint (e.g., *"Dhundi Dash Node: -3.2°C, 86% RH, Pressure falling -2.4 hPa/hr"*).
3. **Ground-Truth vs. Cloud API Delta Panel:**
   - Plots live rolling sparkline (last 60 readings) side-by-side against the active cloud forecast for that checkpoint.
   - Calculates **Model Lag Delta** (e.g., *"Your sensor is 2.8°C colder than forecast — Local Black Ice Override Active"*).
   - Computes rapid barometric pressure drop (`> 1.5 hPa/hr` equivalent) to trigger a **"Local Squall / Incoming Snow Front"** alert.

**Phase 6 Verification Gate:** Playwright test activating the Simulated Car Sensor, verifying live chart updates, verifying temperature delta calculation against the cloud forecast, and ensuring graceful UI messaging when `navigator.bluetooth` is unsupported.

---

## 8. PHASE 7 — INTERACTIVE AWS ARCHITECTURE, GUARDRAILS & FINOPS WALKTHROUGH TAB

Add a dedicated **"Architecture & FinOps"** tab inside the app so technical reviewers can inspect the production AWS engineering live:
1. **Interactive Playable Architecture Diagram (SVG/React Flow — NOT static text):**
   - Step-by-step walkthrough (Next/Prev/Auto-play + clickable nodes) covering the complete data & safety path:
     1. **CloudFront + Private S3 (OAC):** Global edge delivery of SPA & cached Polly audio.
     2. **EventBridge Scheduler → AWS Step Functions:** Decouples upstream weather providers from user traffic (visitors NEVER directly hit external weather APIs; scheduled ingestion handles retries, provider comparison, and flip/whipsaw detection).
     3. **API Gateway + Throttling + Lambda + DynamoDB:** Sub-50ms reads with TTL caching, 429 fault resilience, and out-of-order rejection.
     4. **Deterministic Rule Engine → Bedrock Guardrails → Numeric Verifier → Amazon Polly:** Zero-hallucination bilingual voice pipeline.
     5. **FinOps & Kill-Switch Controls:** SSM Parameter Store kill-switches (`ENABLE_BEDROCK`, `ENABLE_POLLY`, `ENABLE_HAZARD_WRITES`), daily token/request caps in DynamoDB, and 8 CloudWatch Alarms (5XX spike, Lambda duration, DynamoDB throttles, Bedrock/Polly daily cap, Step Functions failure, API Gateway 4XX/429 burst, estimated monthly spend).
2. **Live System Health & FinOps Status Strip (`GET /api/system-health`):**
   - Displays real-time (or gracefully degraded) badges: Cache Hit Ratio, Active Kill-Switches, Daily Budget Remaining, Last Step Functions Ingestion Run, and Estimated Idle Monthly Cost breakdown table.
3. **Infrastructure-as-Code Updates:**
   - Update the existing AWS IaC template (SAM/CDK/Serverless) in the repo to define the SSM parameters, DynamoDB TTL attributes, CloudWatch Alarms, and IAM least-privilege policies for Bedrock/Polly/SSM.

**Phase 7 Verification Gate:** Verify IaC template validates cleanly (e.g., `sam validate` / `cdk synth` / schema check if CLI present), `/api/system-health` responds cleanly, and Playwright walks through all architecture nodes.

---

## 9. PHASE 8 — PRODUCTION HARDENING & END-TO-END PLAYWRIGHT AUDIT

Execute a comprehensive final audit before declaring completion:
1. **Type Safety & Lint:** Zero TypeScript/Python type errors, zero lint warnings on modified/new files.
2. **Unit & Integration Test Suite:**
   - Deterministic rule engine (all 4 vehicles, black ice at 0 cm, best crossing window, return-trip trap).
   - Copilot numeric & verdict verifier (adversarial hallucination test cases).
   - API 429 fault tolerance & out-of-order rejection regressions.
3. **Playwright E2E Suite (`tests/e2e/passshift-100x.spec.ts`):**
   - Test both **Desktop (`1440×900`)** and **Mobile (`390×844`)** viewports.
   - Assert zero uncaught `pageerror` and zero console errors.
   - Verify no horizontal overflow on mobile (`document.documentElement.scrollWidth <= window.innerWidth`).
   - Walk through: Scenario Replay Bar → Vehicle Selector → Trip Simulator (Return-Trip Trap) → Corridor Map + Emergency Sheet + Hazard Report → Snow Lens 36h Scrubber → Bilingual Copilot + State Mutation → BLE Simulated Sensor → Architecture & FinOps Walkthrough.
4. **Final Summary in `PROGRESS.md`:** Document all new endpoints, env vars, IaC resources, test commands, and exact pass/fail counts.

---

## 10. EXECUTION PROTOCOL

Execute strictly in order: **Phase 0 (Repo Audit & `PROGRESS.md` creation) → Phase 1 → Phase 2 → Phase 3 → Phase 4 → Phase 5 → Phase 6 → Phase 7 → Phase 8**.
At the end of each phase:
1. Run `npm run typecheck` (or equivalent), unit tests, and build.
2. Fix any failures immediately.
3. Update `PROGRESS.md`.
4. Proceed directly to the next phase without pausing to ask for permission.

Begin Phase 0 now.