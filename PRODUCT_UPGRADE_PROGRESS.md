# PassShift product upgrade progress

This tracker covers the product review, guest-first accounts, and their release dependencies. Use [MASTER_UPGRADE_PROGRESS.md](MASTER_UPGRADE_PROGRESS.md) for the original technical upgrade and its deployment history.

Every checklist row has an acceptance check. An unchecked row is open. When picking up a row, record its status as **in progress**, **blocked**, **local verified**, or **live verified**, with the commit, test or reproduction, environment, and relevant artifact or execution ID. Check it off after the applicable release gate passes. Treat every **Baseline** below as prior evidence for the existing feature.

## Release gates and current baseline

- [ ] **G01 — Phase 3 real AWS release (blocked).** CloudFormation rolled back when CloudFront creation returned 403 and required account verification. See Phase 3 and Resume in the master tracker for the support request, change set, and rollback. After verification clears, recheck Free Tier eligibility and usage, validate and build SAM with profile `hackathon` in `ap-south-1`, review the change set, deploy, and upload the site per README. Pass `node scripts/verify-gate.mjs <ApiBaseUrl> --proof`, `node scripts/verify-suite.mjs <ApiBaseUrl>`, and the documented site smoke check. Confirm dated LIVE reads, execution and artifact proof, replay race outcomes, watch test-sink capture, and telemetry.
- [ ] **G02 — Phase 4 QA and live release (local QA recorded, live pending G01).** Baseline is commit `93710882680b84e80788b31a5db8f8d1dfeadbb9` plus subsequent local polish. Latest reported local build and 181 tests passed (165 backend, 16 frontend). Fixture QA covered desktop and mobile. Close the Manali/Solang overlap through F11/U11 and verify keyboard access to full proof identifiers. Re-run the traveler and proof flows on the deployed site and record results.
- [ ] **G03 — Phase 5 offline and deep links (pending).** Use A04 and C07 for versioned, revalidated links and a service worker with an offline trip card. Verify fresh, stale, offline, online recovery, and invalid-link paths. Track C14 separately for installation.
- [ ] **G04 — Phase 5 CI (pending).** GitHub Actions runs build and tests on pull requests and reports failures as failing checks.
- [ ] **G05 — Phase 5 architecture records (pending).** Publish the three planned ADRs from the master specification and update the README with their links and the current verification commands.
- [ ] **G06 — Phase 5 final verification and demo (pending).** Pass build, tests, desktop and mobile Playwright MCP, accessibility checks, and live AWS proof. Clean temporary deliverables and verify submission requirements. Record a demo under three minutes showing the traveler outcome alongside a real execution ID and status, DynamoDB diff, or S3 artifact URL. Lead with LIVE data or clearly label deterministic recorded replay.

Follow the real-AWS vertical slice rule in [AGENTS.md](AGENTS.md). Resume at G01 and finish the open Phase 4 release before taking a new feature into implementation. The documented Phase 4 local-only override applies to that work. For each product slice, verify locally, deploy, verify the changed flow on real AWS, and record the evidence before starting the next feature. Use Playwright MCP for every UI change and resolve related console and network errors. For infrastructure changes, check costs, use SAM and least-privilege IAM, and use structured logs without personal data or secrets. Update CREDITS.md for major libraries or external APIs.

## Latest local checkpoint — 2026-12-19 11:38 IST

- **Green local baseline — commit `4bb7998` (on `9371088`).** `npm run build` passes (typecheck, ESLint, Vite). Backend `npm test` 171/171 passed; frontend `npx vitest run frontend/src` 61/61 passed; `git diff --check` clean.
- **Unblocked after the previous session stopped mid-edit.** Added missing `frontend/src/detail-modal.css` imported by `Details.tsx`; fixed `accountAuth.test.ts` typecheck casts; gave the garage profile select an explicit accessible name (`Profile`/localized) so Playwright and screen readers get the right label.
- **Integrated fixture QA passed.** `verify-phase4/polish/upgrade-qa/verify.mjs` completed the full guest/account/planner/return/persistence flow at 390×844, 1024×768, and 1440×900 with zero console or network errors. Evidence: `verify-phase4/polish/upgrade-qa/flow.txt`, `390-*.png`, and the `### Result` JSON. Rebuild that fixture with `VITE_API_BASE_URL=''` and empty Cognito vars before running; `frontend/.env.local` otherwise bakes the deployed AWS API. The flow reports a bounding-box `headerOverlap: true` at 390 (Sign in button and mode bar boxes touch by a few pixels); it is not asserted and looks visually separated in `390-hero.png`.
- **Still open locally.** G03 offline/PWA/deep-link verification (service-worker assets and offline tests exist, committed); G04 `.github` CI workflows absent; G05 ADRs and README refresh absent; G06 final desktop/mobile Playwright, accessibility, cleanup, and demo recording. Hosted accounts, road status, validated travel durations, full spoken brief, calendar client import, and all real-AWS checks remain open.
- **Blocked on AWS account verification.** G01 CloudFront deployment and everything live-dependent (G02, H15, J01–J04) remain pending. Resume at G01 only after the CloudFront verification clears.

## Local implementation handoff — product upgrade

The user approved local implementation across product slices while the Phase 3 AWS release remains blocked. Separate AWS release signoff is still required. The vertical slice release checks and all unchecked acceptance criteria remain open. Worker reports below record scoped results, with integrated QA pending.

| IDs | Status and evidence | Outstanding acceptance |
| --- | --- | --- |
| F01/F02/F05–F08, U01–U03/U21/U22/U25/U27 | Partial local verification. Corridor hook and crossing controls restore LIVE trip selection, clear unavailable selections, expose retry, display dates/risk/availability and Started/Ended states using IST, and retain valid data where applicable. Three presentation tests passed. | Integrated Playwright desktop/mobile, screen-reader semantics, language props, existing LIVE ingestion action for stale recovery, and fresh publication on AWS. |
| F03/F04, U28, C03/C09 | Local verified for scoped Driver paths. Fifteen tests, scoped ESLint and frontend build passed. Playwright MCP at 1920×1080 and 390×844 verified reversed Hindi, clipboard accuracy and compact layout with zero console/network errors; evidence in driver-upgrade. Driver brief uses selected vehicle, forecast window and itinerary. Vehicle verdict differences explained. | Unsupported audio visibly disabled. Full spoken brief, live playback and AWS release remain pending. C08 full Hindi still open. |
| A01/F09/C04/C12 | Partial local verification. Eighteen planner tests and frontend compilation passed. Earliest departure, steadiest and maximum-gap rankings, minimum-gap/confirmed-stay constraints, HOLD suppression, reverse return-only planning and persisted return selection implemented. | Validated travel durations are missing; usable stay is explicitly unknown. Playwright MCP could not reach the fixture server; desktop/mobile integrated QA and complete hero-to-plan acceptance pending. |
| A02/A04/C02/C10/C13/C15 | Partial local verification. Trip Tools implement guest trip saving, versioned share links, English/Hindi preview, forecast comparison, calendar export and official advisory links. Eleven targeted tests, scoped ESLint and Vite build passed. Playwright MCP at both widths verified save, reopening shared links and calendar downloads. | Road access marked unknown. Verify attributable road-status publication/freshness, calendar client import, group access and current-change handling. Desktop hero controls overlap map; integration fix and QA required. |
| H01/H02/H07–H12, C01/C02 | Partial local verification. Account drawer includes trip views/resume/removal, vehicle presets/defaults, monitoring records, forecast changes, Hindi preferences and account import. Scoped ESLint and isolated Playwright MCP at both widths passed guest persistence, language switching and focus restoration, with zero console errors or external requests on corrected fixture run. | First fixture run inherited deployed API URL and had read-only CORS failures. Final rebuild then hit concurrently missing offline.ts. Integrated guest, signed-in, alert and cross-device flows pending. |
| H01/H05/H06/H13/H14 | Partial local verification. useProfile/profileStore expose preferences, trips, garage, alerts, session, sync status, sign-in/out and explicit guest import through TripContext.profile. Five store tests, TypeScript and targeted ESLint passed. Import deduplicates and does not activate guest alerts; writes retry against latest server version. | Integrated QA, shared-browser privacy, alert activation/cancellation and actual cross-device conflict behavior on AWS pending. |
| H03/H04/H06/H14 | Partial local verification. accountAuth implements Cognito email/optional Google PKCE, state/nonce validation, session restoration/expiry/logout and authenticated profile GET/PUT with explicit 409 handling. Seven tests and ESLint passed. | Repository-wide typecheck at that point reported concurrent unused GarageVehicle import in useProfile.ts. Cognito callback/logout origins require trailing slash. Hosted callbacks, failure/cancellation and live sign-out pending. |
| H03–H06/H15 | Partial local verification. SAM identity infrastructure and owner-scoped profile storage with conditional versioned writes implemented. All 171 backend tests passed, including six profile tests; TypeScript, profile lint, frontend compilation, SAM validation and account Lambda build passed. See [account setup](docs/account-setup.md). | Repository-wide build at that point blocked on no-useless-assignment in useCorridor.ts. Hosted authentication, real profile persistence, account isolation and AWS verification pending. No external registration or deployment performed. |

Reported test counts are scoped snapshots and overlap with full-suite counts; do not add them to the historical 181-test baseline. No new integrated full-suite total, commit, AWS execution or deployment evidence was supplied. G01–G06 remain open. Items without worker evidence retain their existing acceptance criteria and open status.

## F — Review fixes

**Baseline.** The public build previously opened a replay, and its LIVE endpoint served stale last-known-good data after an upstream timeout. The local review found inconsistencies in Hindi output, forecast selection, refresh, and focus. Evidence: [traveler interactions](verify-phase4/polish/review-trip/observations.txt), [reload checks](verify-phase4/polish/review-trip/followup-observations.txt), [driver and proof](verify-phase4/polish/review-depth/result.txt), [public stale forecast](verify-phase4/polish/review-public/phone-live.png).

- [ ] **F01 — LIVE default.** A clean visit loads LIVE data. A deliberate demo action or explicit replay link opens a clearly labeled recorded scenario.
- [ ] **F02 — Stale recovery.** Diagnose the ingestion timeout and verify a successful publication returns LIVE to fresh. Show last-known-good age and a usable retry when ingestion or reads fail again.
- [ ] **F03 — Hindi copy.** Selecting Hindi keeps the visible brief, audio script, and copied WhatsApp message in Hindi.
- [ ] **F04 — Reversed Hindi direction.** After route reversal, the displayed itinerary, Hindi script, and copied directions agree on origin, destination, and leg order.
- [ ] **F05 — Day and window semantics.** Screen readers announce the day-level risk separately from the selected crossing verdict. A HOLD day with a GO window is understandable.
- [ ] **F06 — Started and ended windows.** The picker shows Started or Ended before selection, and its time eligibility agrees with the detail view at IST boundaries.
- [ ] **F07 — Reload preferences.** Restore vehicle, direction, date, outbound window, and return selection. Surface any saved option that needs reselection after revalidation.
- [ ] **F08 — Unavailable date context.** Switching from a valid date to unavailable data clears the old crossing time and verdict.
- [ ] **F09 — HOLD outbound.** A HOLD outbound suppresses the stay estimate and explains why the pair is unsuitable, including when the return is GO.
- [ ] **F10 — Dialog focus.** Escape and dismissal restore focus to the control that opened the dialog, with a predictable fallback if it disappears.
- [ ] **F11 — Manali tooltip.** Opening Manali leaves the Solang label readable at desktop and mobile widths and keeps the tooltip inside the viewport. Coordinate with U11 and G02.
- [ ] **F12 — Window change explanation.** The old and new windows and the reason for switching remain available until dismissal.

## A — Core traveler features

**Baseline.** Round-trip planning, official links, forecast history, WhatsApp copy, and schematic checkpoint interactions already exist. Evidence: [round-trip planner](verify-phase4/polish/review-trip/desktop-return.png), [mobile visibility](verify-phase4/polish/review-trip/phone-return.png), [three-run comparison](verify-phase4/polish/review-depth/390-latest.png).

- [ ] **A01 — Complete round-trip planner.** From the hero, enter origin, date, vehicle, and desired destination time. Get a suitable outbound/return pair or a reason no pair works. Most stable, More time, and Earliest departure rank eligible options accordingly. Label forecast-window gaps and account for travel duration before showing usable stay. Offer why, save, share, and watch actions as their dependent slices land. Requires F05–F09.
- [ ] **A02 — Official road status.** Show weather verdict and road access separately near the recommendation. Link to the [district advisory](https://hplahaulspiti.nic.in/travel-advisory/), [daily report](https://hplahaulspiti.nic.in/notice/daily-status-of-road-report/), or [road status](https://hplahaulspiti.nic.in/road-status/). Show attributable publication date and freshness where available. Missing, stale, or ambiguous route coverage yields unknown/unverified.
- [ ] **A03 — Explain forecast stability.** Explain the deciding checkpoint, three-run swing, newest change, and latest-only versus recommended window. A compact chart exposes each run value accessibly. The Whipsaw example demonstrates substantial swing despite small net change. Use measured values and calibrated confidence only. Requires F05 and F12.
- [ ] **A04 — Revalidated share links.** Version URL preferences for both legs, date, direction, and vehicle with the shared assessment reference. On open, fetch current data and show changes or inability to revalidate. Preview English/Hindi WhatsApp copy with both windows, publication time, and the official advisory link. Keep personal data out of public URLs. Requires F03/F04, A01/A02, and U28.
- [ ] **A05 — Weather-aware schematic map.** Show checkpoint-local snow and subtle weather layers for the selected run and crossing time. Provide a time scrubber, readable labels, deciding checkpoint and route highlights. Run changes update affected checkpoints and work with reduced motion. Label the map schematic. Requires F11 and the relevant U11–U16/U24 map controls.

## U — UI refinements

**Baseline.** The local shell already has three day pills, a crossing stepper, checkpoint controls, shortcuts, and some reduced-motion styles. Validate the requested behavior across the affected views. Evidence: [local polish and QA](verify-phase4/polish/), [mobile day pills](verify-phase4/polish/day-pills/390.png). Use [WCAG 2.2](https://www.w3.org/TR/WCAG22/) for keyboard, focus, non-color indicators, and touch targets.

- [ ] **U01 — Day names.** Tomorrow and localized weekday names replace offset-only labels at supported widths.
- [ ] **U02 — Dates.** Each day pill shows its actual calendar date, using the same IST day as its forecast.
- [ ] **U03 — Date availability.** Days with missing forecasts have a visible and accessible unavailable state before activation.
- [ ] **U04 — Relative age.** The hero displays age from publication time and distinguishes fresh and stale states. Requires F02.
- [ ] **U05 — Expected update.** Show the next expected issue/update only when a known schedule supports it.
- [ ] **U06 — Persistent why.** The current recommendation's reason stays reachable directly from the hero. Use F12 and the A03 explanation when available.
- [ ] **U07 — Window transition.** Changing the selection gives brief visual feedback without shifting layout or delaying keyboard state. Requires U24.
- [ ] **U08 — Route reversal.** A visible, labeled control reports and updates the origin and destination with keyboard and touch.
- [ ] **U09 — Return planner entry.** The hero exposes the existing return planner within the first mobile viewport and carries current plan inputs into it. A01 owns pair generation.
- [ ] **U10 — Mobile navigation.** Primary traveler sections are reachable from a compact nav with a labeled active state and accessible targets.
- [ ] **U11 — Tooltip placement.** Extend F11 to all checkpoints, nearby names, viewport edges, and supported widths.
- [ ] **U12 — Pin hit areas.** Tap targets meet the applicable sizing criteria without increasing visual pin size or triggering adjacent pins.
- [ ] **U13 — Deciding checkpoint.** The verdict names the controlling checkpoint when evidence identifies one and follows the selected window.
- [ ] **U14 — Route highlight.** Selecting a checkpoint highlights its corresponding segment with a legible non-color cue. Requires U25.
- [ ] **U15 — Keyboard pins.** Every checkpoint is keyboard reachable and operable, with visible focus and predictable navigation order.
- [ ] **U16 — Mobile checkpoint sheet.** Touch opens a readable sheet with checkpoint data, usable dismissal, and correct focus and scroll behavior. Requires U12 and U18.
- [ ] **U17 — Back to plan.** Checkpoint details offer a direct return to the same itinerary and selections. Requires U09/U16.
- [ ] **U18 — Focus return.** Expand F10 coverage to drawers, sheets, proof, and other overlays. Tab and Escape return focus correctly.
- [ ] **U19 — Restore scroll.** Switching sections and returning restores the prior scroll position for each section.
- [ ] **U20 — Loading skeletons.** Placeholder geometry matches the real forecast and itinerary layout without displacing controls on load.
- [ ] **U21 — Retain valid data.** Failure of optional history, audio, or proof requests preserves the last valid forecast and its freshness label.
- [ ] **U22 — Retry actions.** Unavailable views explain what failed and retry the relevant request while preserving valid inputs. Extends F02/F08.
- [ ] **U23 — Shortcuts entry.** A visible keyboard-accessible entry opens help for the existing shortcuts and describes their scope.
- [ ] **U24 — Reduced motion.** Verify system reduced-motion preference across existing transitions and new map, dialog, and window effects.
- [ ] **U25 — Non-color indicators.** Day, crossing, checkpoint, and status cues include visible text or an equivalent distinguishable symbol with an accessible label.
- [ ] **U26 — Time meanings.** Label forecast issue time, publication time, and travel windows separately on applicable surfaces.
- [ ] **U27 — IST formatting.** Format crossing and forecast timestamps consistently, identifying IST in their context, including near midnight. Builds on U26.
- [ ] **U28 — Copy preview.** The WhatsApp preview and success confirmation match the clipboard payload for the active itinerary and language. Requires F03/F04.

## C — Customer features

- [ ] **C01 — Remember vehicle.** The default vehicle survives reload and a new browser session on the same device. Builds on F07 and H01.
- [ ] **C02 — Resume trip.** Reopen a saved local itinerary with current forecasts and review changed or expired selections. Builds on F07, H01, and A01.
- [ ] **C03 — Vehicle comparison.** Compare 2WD and 4×4 on the same route, day, and window and explain any verdict difference.
- [ ] **C04 — Minimum stay.** The traveler can require a minimum usable destination stay. The planner excludes shorter or unverifiable pairs and explains an empty result. Requires A01 and validated travel durations.
- [ ] **C05 — Watch both legs.** Use the existing watch infrastructure to distinguish outbound and return changes, with opt-in and one notification per qualifying change. Verify delivery and retry behavior on AWS. Requires A01.
- [ ] **C06 — Departure reminder.** An opt-in reminder uses the current departure time, points to a fresh conditions check, and can be updated or canceled without duplicates.
- [ ] **C07 — Offline trip card.** A previously saved card opens offline with recorded windows, provenance, and a prominent timestamp and freshness warning. Revalidate on reconnect. Requires C02.
- [ ] **C08 — Full Hindi.** Translate navigation, warnings, explanations, and sharing. Verify language consistency in both directions, including audio and unavailable states. Builds on F03/F04.
- [ ] **C09 — Driver-friendly mode.** Large controls and a short spoken pre-departure brief use the current route, windows, and language. Build on the existing Driver Brief and C08.
- [ ] **C10 — Changes since last visit.** Compare the saved last-seen forecast with the current one, including meaningful weather deltas and whether either leg needs review. Show a first-visit or missing-history state. Requires A03 and C02.
- [ ] **C11 — Alternative days.** When the active day is unsuitable, rank available upcoming alternatives and explain why none qualify if applicable. Requires A01 and U03.
- [ ] **C12 — Return-first planning.** A traveler already at the destination can prioritize a suitable return with correct direction and timing. Builds on A01.
- [ ] **C13 — Calendar export.** Export both selected windows and optional recheck reminders with correct dates and timezone in a calendar client. Requires A01/U27.
- [ ] **C14 — Installable PWA.** Verify installation, app launch, cache upgrades, and offline fallback on a compatible target device. Requires C07.
- [ ] **C15 — Group itinerary sharing.** Multiple recipients open the same revalidated plan with appropriate access controls and current change notices. Requires A04 and C10.

## J — Demo and proof

**Baseline.** Proof already exposes the execution graph, browser verification, and race and failure scenarios. The upgraded local history stepper passed zero-network QA. The older public site's history action attempted ingestion during review. Evidence: [current proof UI](verify-phase4/polish/review-depth/1920-proof.png), [local Phase 4 record](MASTER_UPGRADE_PROGRESS.md#phase-4--frontend-remastery-4-lines-181230).

- [ ] **J01 — Compact proof receipt.** Next to the published decision, show the verified execution status, snapshot match where established, publication age, and a route to the existing proof view. Claims match the selected decision and actual checks. Requires G01.
- [ ] **J02 — Guided demo.** An optional labeled scenario shows clear Manali, a worsening tunnel checkpoint, recommendation change, a better crossing, return planning, and the corresponding proof. Requires F01, A01, J01, and J03.
- [ ] **J03 — Read-only history.** On the deployed site, stepping through existing runs makes zero ingestion requests and does not create executions. Preserve retrospective share and audio safeguards.
- [ ] **J04 — Resilience replay.** Labeled cases show timeout, validation rejection, concurrent publishers, failed snapshot verification, and worsening suitability with state transitions and corresponding recorded evidence. Verify real AWS evidence where available and label simulated cases. Requires J01/J03.

## L — Longer-term backlog

- [ ] **L01 — Multiple corridors.** Add a second route with independently validated checkpoint coverage, sources and thresholds. Keep data and UI scoped to the selected corridor.
- [ ] **L02 — Forecast accuracy.** Compare archived forecasts against independent observations by checkpoint and lead time. Report coverage, missing data, and reproducible error metrics.
- [ ] **L03 — Personalized optimization.** Apply arrival, stay, vehicle, and return constraints consistently and explain when no itinerary satisfies them. Requires A01 and C04.
- [ ] **L04 — Verified road notice ingestion.** Automate attributable, route-matched official notices with publication dates, validity windows, deduplication, and review for ambiguous notices. Requires A02 and source reliability validation.
- [ ] **L05 — Monitoring timeline.** Show ordered forecast and recommendation changes for one tracked itinerary, with timestamps and leg context. Requires C05/C10.
- [ ] **L06 — Operator dashboard.** Authorized operators can monitor several scoped journeys with current status and changes. Verify that records outside their scope are inaccessible. Requires L05 and H04/H05.
- [ ] **L07 — Low-connectivity view.** A text-first view gives route verdict, windows, and freshness under a recorded constrained-network test. Builds on C07.
- [ ] **L08 — Grounded trip assistant.** Answer itinerary questions using validated planner results and attributable sources. Show when data is missing, stale, or unable to support an answer. Requires A01/A02/A03.

## H — Guest-first accounts

Implement H01 alongside the guest persistence work, finish guest saved trips and A01 before adding accounts, and pass G01/G02 before deploying identity infrastructure. The guest experience is the acceptance baseline throughout.

- [ ] **H01 — Device-local guest storage.** Store preferences, language, and a saved trip locally. Reload preserves it, a clear action removes it, and unavailable storage leaves the public planner usable. Builds on F07.
- [ ] **H02 — Optional entry points.** Open directly to the dashboard. The header offers Sign in and saving can explain the benefits of synchronization. Continue as guest and dismissal preserve the pending itinerary. Requires H01.
- [ ] **H03 — Cognito sign-in.** Offer Continue with Google through Cognito federation and Continue with email through Cognito. Successful, canceled, and failed callbacks return to an understandable state without losing the plan. Requires H02.
- [ ] **H04 — Protect personal routes.** Use an API Gateway JWT authorizer for account endpoints. Guest access continues for LIVE forecasts, three-day views, map, round-trip planning, EN/HI audio, WhatsApp sharing, and AWS proof. Missing, expired, or invalid tokens fail on personal routes. Requires H03.
- [ ] **H05 — Owner-scoped account storage.** DynamoDB trips, vehicles, preferences, and alerts use the authenticated subject for ownership. Two-account tests confirm reads, mutations, lists, and deletes are isolated. Conditional writes cover repeated or concurrent changes. Use the existing alert infrastructure. Requires H04.
- [ ] **H06 — Cross-device synchronization.** A saved trip or preference updated on one device appears on a second signed-in device. Verify conflict handling and retry behavior. Requires H05.
- [ ] **H07 — Personalized dashboard.** Show the upcoming trip, both legs, and relevant changes with routes to review or manage it. Include an empty state for new accounts. Requires H06 and A01.
- [ ] **H08 — My Trips.** Create, manage, and reopen multiple itineraries under upcoming, completed, and saved views. Revalidate the plan on open. Requires H06 and C02.
- [ ] **H09 — My Garage.** Save and set a default vehicle, then use it in the planner across devices. Requires H06 and C01.
- [ ] **H10 — My Alerts.** List and manage the signed-in user's monitored windows and consent. Canceled watches stop notifying. Requires H05 and C05.
- [ ] **H11 — What's changed.** Show meaningful updates for the user's saved legs since the last visit and link to the affected plan. Requires H07 and C10.
- [ ] **H12 — EN/HI preference.** Persist the selected UI and brief language across devices and verify guest-to-account transitions. Requires H06 and C08.
- [ ] **H13 — Opt-in guest import.** After sign-in, preview locally saved data and ask whether to import. Declining leaves it on the device. Retrying an accepted import returns the same result without duplicate trips or watches. Requires H01 and H05.
- [ ] **H14 — Privacy and sign-out.** Explain what stays on the device and what syncs. Keep tokens and personal fields out of share links and logs. Sign-out clears private client state and closes account views while leaving the public planner usable. Verify on a shared browser with a second account. Requires H03–H06.
- [ ] **H15 — Account release verification.** Verify on AWS and with Playwright MCP that guest entry, Google/email callbacks, cancellation, session expiry, sign-out, both languages, two-account isolation, cross-device sync, and repeated import pass. Record redacted evidence. Requires H01–H14.
