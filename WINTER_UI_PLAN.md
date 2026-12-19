# PassShift Winter UI Plan

Goal: turn PassShift into a Winter Hacks–winning, Flighty-grade decision product — **answer first, evidence second, delight third** — with an Alpine Winter Carnival visual identity. Every part ships as a small, verified local commit (build + unit tests + integrated fixture QA + screenshots). No work is left half-applied.

## Design principles

1. **Answer before chrome.** The verdict and next-best window must be visible before illustration or secondary controls, especially on mobile.
2. **One primary action per view.** Everything secondary lives in a compact action row or disclosure.
3. **Winter is a system, not a sticker.** Palette, typography, scene lighting, copy, motion, and states all respond to the forecast verdict and season.
4. **Honest luxury.** Never invent road status, travel durations, confidence scores, or live data. Label replay/demo states clearly.
5. **One signature moment.** Weather-responsive diorama + shareable Winter Pass postcard.
6. **Craft in the details.** Microcopy, focus states, reduced motion, loading/empty/error states, and responsive polish at 390 / 1024 / 1440 / 1920.

## Roadmap

| Part | Status | Scope | Verification |
| --- | --- | --- | --- |
| **1** | **Done** `c9b1afd` | Winter design foundation: tokens, self-hosted Bricolage Grotesque + Noto Sans Devanagari, frosted header, snow layer, Winter Hacks header/footer badge, base panel elevation | Build, 171 backend + 61 frontend tests, fixture QA 390/1024/1440 |
| **2** | **Done** | Pass Board hero: decision-first hierarchy, prominent Best Window CTA, stronger verdict typography, collapsed secondary actions into More disclosure, mobile/tablet story-before-scene order, verdict-responsive winter scene palette, pine/lodge/star scene art; follow-up: frosted forecast-day cards with risk signals and time-of-day tinted crossing-window stepper; removed Winter Hacks '26 header/footer marks | Build, unit tests, fixture QA 390/1024/1440, HOLD-state + More-menu check, 4-slot stepper screenshots |
| **3** | **Done** `5985c42` | Trust receipt under hero with honest local-fixture state, collapsible proof facts and S3 check; AWS Proof moved out of traveler tabs into Expedition Log; Scenarios menu replacing the 3-way replay switcher with replay chip + Back to live; local auth cleanup (Saved trips entry, no dead provider buttons, honest local note); header grid fixes 390px overlap | Build, 171 backend + 66 frontend tests, fixture QA 390/1024/1440, receipt/scenarios/replay/Expedition Log/account screenshots |
| **4** | Planned | Why-this-verdict story strip: deciding checkpoint, three-run trend sparkline, biggest swing, what changed, grounded rule explanation; expandable full forecast matrix | Build, tests, fixture QA, screenshots |
| **5** | Planned | Three-day Pass Strip + ranked alternatives: day-level risk/best window summary, one-tap switch, best upcoming recommendation when active day is HOLD | Build, tests, fixture QA, screenshots |
| **6** | Planned | Winter Pass postcard: generated shareable/downloadable card with scene, verdict, best window, timestamp/provenance; WhatsApp/Web Share integration | Build, tests, fixture QA, screenshot of downloaded card |
| **7** | Planned | Mountain Mode: offline-ready saved trip card with provenance + freshness warning, reconnect revalidation, install prompt, driver-friendly departure view | Build, tests, offline/online fixture QA (network off/on) |
| **8** | Planned | Expedition Log proof experience + guided Winter Hacks demo scenario: readable AWS execution timeline, copyable IDs/artifacts, clearly labelled deterministic replay walkthrough | Build, tests, fixture QA, screenshots |
| **9** | Planned | Design-system sweep + accessibility polish: unify Planner, Driver Brief, TripTools, Forecast matrix, Account drawer, modals, language toggle, buttons/cards/forms; contrast/focus/reduced-motion/keyboard checks; final tracker updates | Build, tests, axe/Playwright at 390/1024/1440/1920, tracker update |

## Part 1 progress log

- `c9b1afd` feat(ui): alpine winter foundation, display fonts & event badge
  - Created `frontend/src/winter-theme.css`.
  - Added `@fontsource-variable/bricolage-grotesque` and `@fontsource-variable/noto-sans-devanagari`; updated `CREDITS.md`.
  - Added deterministic, pointer-transparent snow layer (disabled for reduced motion and print).
  - Added compact-responsive Winter Hacks badge and footer signature.
  - Verified: `npm run build` passes; backend 171/171; frontend 61/61; fixture QA 390/1024/1440 passes with zero console/network errors.

## Part 2 progress log

- `b2eef5a` feat(ui): decision-first pass board hero with verdict-responsive winter scene
- Scope: Pass Board hero only.
- Checklist:
  - [x] Add `data-verdict` scene state to hero.
  - [x] Verdict-responsive GO / HOLD / CAUTION winter palettes and scene tint.
  - [x] Add pine silhouettes, lit lodges, warm windows, and HOLD stars to the schematic scene.
  - [x] Promote best/alternative window to a large two-line CTA card.
  - [x] Increase verdict display scale and tighten story rhythm.
  - [x] Move Rules and Watch window into a `More` disclosure; keep Listen/language/Copy + Plan return visible.
  - [x] Reorder hero on <=1200px so the answer/CTA appear before the illustration.
  - [x] Verify fixture build + QA + screenshots; inspect responsive defects.
  - [x] Commit locally.
- Problem found during verification: `.story` has `pointer-events: none`, so the new `More` summary needed explicit `pointer-events: auto`; fixed before commit.
- Evidence:
  - `frontend/src/passboard.css` (new), `frontend/src/Range.tsx`, `frontend/src/main.tsx`.
  - `npm run build` passes; backend 171/171; frontend 61/61; `git diff --check` clean.
  - `verify-phase4/polish/upgrade-qa/verify.mjs` passes 390/1024/1440 with zero console/network errors.
  - Extra HOLD-state + More/Rules check passed (`verify-hold.mjs` temp harness); screenshots `part2-hold-1440.png`, `part2-more-1440.png`.
  - Screenshot review: mobile first viewport now shows verdict + Best Window CTA before illustration; GO/HOLD/CAUTION scenes shift mood; More opens Rules/Watch correctly; no overflow.
  - Note: pre-existing non-asserted `headerOverlap: true` at 390 (account button vs mode row bounding boxes) remains out of Part 2 scope; address in Part 3 header/account cleanup.

### Part 2 follow-up — brand cleanup, day strip, time-of-day stepper

- `9638a36` feat(ui): polish forecast days and tint time picker by time of day
- User feedback: remove the "Winter Hacks '26" mark; redesign the forecast-day selector; make the crossing-window picker follow the theme.
- User chose **Time-of-day tint** for the crossing-window stepper (over verdict-only / hybrid / neutral).
- Changes:
  - Removed the Winter Hacks '26 header badge, footer signature, and their CSS.
  - Rebuilt `.datePills` as frosted day cards: display-font day name, calendar date, risk dot + label, dashed unavailable state, deep-ink selected card with risk accent bar. Added `data-risk` via `daySignal()` (no change to accessible labels/text) and a unit test for unavailable/stale states.
  - Crossing-window stepper now carries `data-slot` and takes dawn lavender, morning sky, midday gold, or dusk rose-berry tint across surface, border, ink, focus ring, arrows, and dropdown. Transition disabled under reduced motion.
  - Hero scene tint remains driven by GO/HOLD/CAUTION verdict; stepper follows time of day, so the two signals stay distinguishable.
- Verified:
  - `npm run build` passes; backend 171/171; frontend 62/62; `git diff --check` clean.
  - `verify-phase4/polish/upgrade-qa/verify.mjs` passes 390/1024/1440 with zero console/network errors.
  - Extra 4-slot check (`verify-slots.mjs` temp harness): stepper colors, dropdown tint, selected option, and risk dots render correctly at 1440 and 390; screenshots `slot-0..3-1440.png`, `slots-dropdown-1440.png`, `slot-3-390.png`, `dates-1440.png`.

## Part 3 progress log

- `5985c42` feat(ui): add trust receipt, scenario menu and expedition log
- Scope: trust receipt, proof navigation, scenario menu, local account cleanup, header grid.
- Checklist:
  - [x] Add `receipt.ts` receipt-state derivation + unit tests: only real AWS execution ARNs can show confirmed publication; local fixture shows `Unconfirmed`.
  - [x] Rebuild `ProofReceipt` as an Alpine frosted trust receipt under the hero with collapsed summary and expandable publication facts, copyable ARN/S3 keys, stale/replay/local notes, S3 receipt check, and `Open Expedition Log`.
  - [x] Remove AWS Proof from primary traveler tabs (Overview · Windows · Driver Brief) and expose Expedition Log as a secondary tab-row trigger with status dot plus `Back to crossing tools`; align trigger status with receipt state.
  - [x] Replace 3-way mode switch with Live pill + Scenarios menu (Live forecast / Dec 10 replay / Dec 7–9 replay with `Historical replay · recorded data` subtitles), Escape/arrow/outside-click/focus handling, replay chip with `Back to live`.
  - [x] Local auth cleanup: header entry says `Saved trips` when Cognito is unconfigured; account drawer hides dead provider buttons and shows one honest local-build note while keeping guest trips, garage, alerts, language and clear-data intact. Configured builds keep existing provider buttons.
  - [x] Replace absolute-positioned mobile account button with header grid; add QA `headerOverlap` assertion.
  - [x] Honesty: Expedition Log labels local fixture runs as `LOCAL FIXTURE` with simulated-step banner instead of claiming DynamoDB/AWS publication.
- Evidence:
  - `npm run build` passes; backend 171/171; frontend 66/66; `git diff --check` clean.
  - Fixture bundle rebuilt with blank Vite env; `verify-phase4/polish/upgrade-qa/verify.mjs` passes 390/1024/1440 with zero console/network errors and `headerOverlap: false`.
  - QA flow extended locally for receipts (collapsed + expanded + Check receipt), Scenarios menu, Dec 10 replay chip + Back to live, Expedition Log navigation, and removed provider buttons.
  - Screenshots reviewed: `1440/390-hero`, `-receipt`, `-scenarios`, `-replay`, `-expedition`, `-account`.
  - Mobile replay header compacted to keep Live, Scenarios and replay chip on one row.

## Notes / constraints

- Real AWS gate G01 remains blocked on CloudFront account verification. All work here is local-only and must not claim live AWS verification.
- Local host auth is intentionally not configured: Part 3 hides the dead provider buttons and labels the header entry `Saved trips` with an honest local-build note, without faking authentication.
- Fixture bundle rebuild command (from `frontend/`):
  `$env:VITE_API_BASE_URL=''; $env:VITE_COGNITO_DOMAIN=''; $env:VITE_COGNITO_CLIENT_ID=''; $env:VITE_COGNITO_GOOGLE_ENABLED='false'; npx vite build --outDir ../verify-phase4/polish/upgrade-qa/dist --emptyOutDir`
- Integrated QA: `node verify-phase4/polish/upgrade-qa/verify.mjs` (from repo root).
- Tracker files: this plan + `PRODUCT_UPGRADE_PROGRESS.md` + `MASTER_UPGRADE_PROGRESS.md`.
