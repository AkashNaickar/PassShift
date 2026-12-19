# PassShift

[Open the live demo](https://qkspp448r5.execute-api.ap-south-1.amazonaws.com/) · Manali → Solang Nallah → Atal Tunnel → Sissu

## 60-Second Reviewer Fast-Track

| Reviewer check | Live link |
|---|---|
| [**Welcome Screen**](https://qkspp448r5.execute-api.ap-south-1.amazonaws.com/?welcome=1) | `/?welcome=1` |
| [**Dec 10 Flip (HOLD)**](https://qkspp448r5.execute-api.ap-south-1.amazonaws.com/?mode=flip&window=0530&vehicle=2wd) | `/?mode=flip&window=0530&vehicle=2wd` |
| [**Hidden Whipsaw Trap**](https://qkspp448r5.execute-api.ap-south-1.amazonaws.com/?mode=whipsaw) | `/?mode=whipsaw` |
| [**AWS Proof & Audit Bench**](https://qkspp448r5.execute-api.ap-south-1.amazonaws.com/?tab=proof) | `/?tab=proof` |

The town forecast stayed at **0 cm**. The South Portal forecast jumped from **0.28 to 5.11 cm** for the same three-hour crossing. PassShift compares the latest run with the same five checkpoints and vehicle profile using the full forecast history.

![PassShift showing the 10 December forecast revision](passshift.png)

## Try it in a minute

1. Select **Replay · Dec 10 Flip** and **Step through runs**. Watch South Portal change by +3.99 cm, then +0.84 cm. The total shift is +4.83 cm.
2. Open **AWS execution proof** in Dec 10 Replay. Inject a 429. Step Functions retries twice and the badge changes to **STALE**. The published forecast stays visible.
3. Test an out-of-order run. Compare the attempted time with the DynamoDB fence. Look for `ConditionalCheckFailedException`.
4. Select **Live**, open **AWS Execution Proof** and run a live ECMWF ingest. If the same model cycle is already published, the duplicate is rejected. A fresh replay starts an independent session.

## Vehicle and forecast time

The hero defaults to **2WD / Sedan**. **4×4 / Chains** uses the standard model signal. For 2WD, a portal low at or below 0°C or at least 1 cm of portal snow raises GO to CAUTION. At least 2.5 cm of snow, or 1.5 cm with a low at or below −2°C, raises the verdict to HOLD. These planning rules cannot establish checkpoint policy, pavement conditions or permission to cross. The selector runs locally and never rewrites the AWS forecast.

The displayed age measures time since publication. The IST run time identifies the model initialization. Historical replays show the original run date without a relative age. The audio and written brief use the selected vehicle profile. On Live, the earliest upcoming window is selected on load. A started or ended slot is available for review only. Ranking, return checks, speech and copying exclude started windows. Replay uses its original forecast date.

## What changes the pick?

For the 10 December replay, the latest-only simulation ignores revision triggers and revision totals. All other criteria stay fixed. The 08:30, 11:30 and 14:30 slots tie on GO and 0 cm portal snow, so 08:30 wins on time. North Portal at 08:30 went from 0 to 1.61 to 0 cm. That adds 3.22 cm of total revision despite zero net change. With history, 11:30 wins the remaining tie. This comparison demonstrates a planning preference. It cannot establish which drive was safer.

## Four ways to inspect a crossing

- **Overview & Diff** compares the same three hours across forecasts. Expand a row for snow, air temperature and gusts. Use 08:30–11:30 IST in Flip to see North Portal's first hour change from 0 to 1.61 to 0 cm.
- **Best Window & Round-Trip** ranks eligible windows by severity, then by the sum of peak portal snow and the largest cumulative absolute snow revision at one checkpoint. Earlier slots break ties. Stale data, a single run, elapsed live starts and HOLD are excluded. A return warning appears when an outbound GO or CAUTION faces a return HOLD or the largest adjacent snow increase worsens by at least 2 cm. A GO outbound also triggers a warning when the 14:30–17:30 IST return drops to CAUTION and the portal low crosses from above −2°C to −2°C or below. Confirm local movement limits before departure.
- **Vehicle & Driver Brief** compares two vehicle categories, provides deterministic Aditi audio in English and Hindi and copies a shareable summary. Ice is a possibility, never a diagnosis. Always check the [district road status](https://hplahaulspiti.nic.in/road-status/).
- **AWS Execution Proof** shows the workflow, committed S3 records, cache status and fault controls. A low-traffic cost illustration assumes 120 scheduled workflows, 100 demo sessions and 100 short speech syntheses per month. Verify the [Step Functions](https://aws.amazon.com/step-functions/pricing/) and [Polly](https://aws.amazon.com/polly/pricing/) pricing against account eligibility. This is not a spending limit.

## Architecture

```mermaid
flowchart LR
  UI[React] --> HTTP[API Gateway HTTP API]
  CDN[CloudFront OAC] --> Assets[(Private S3 site prefix)]
  CDN --> HTTP
  HTTP --> API[API Lambda]
  API -->|latest and history| DB[(DynamoDB)]
  API -->|cache miss| Polly[Polly Aditi] --> Audio[(Private S3 audio)]
  API -->|signed playback| Audio
  API -->|start and poll| SF[Step Functions Standard]
  EB[EventBridge every 6 hours] --> SF
  SF --> Fetch[FetchForecast]
  Fetch -->|LIVE| OM[Open-Meteo Single Runs]
  Fetch -->|REPLAY or WHIPSAW| FX[Archived forecast fixtures]
  Fetch -->|valid| Archive[ArchiveSnapshotToS3]
  Fetch -->|upstream failure| Stale[MarkStaleLKG]
  Archive --> S3[(Private S3 snapshots and diffs)]
  Archive --> Publish[ComputeDiffAndPublish]
  Publish <--> S3
  Publish -->|transaction| DB
  Stale -->|metadata only| DB
```

[Template](template.yaml) · [Workflow](statemachine/ingest.asl.json) · [Domain logic](packages/shared/src/diff.ts) · [AWS handlers](backend/src/handlers/)

## The Hard Part

1. **Monotonic publication.** Read a consistent head, bound history to that run, and compute against the same crossing hours. The transaction requires `attribute_not_exists(runTimeUtc) OR runTimeUtc < :newRunTimeUtc` and checks the predecessor is unchanged. A lost race forces recomputation or rejection. An obsolete candidate exercises the actual conditional update so DynamoDB returns its individual rejection code.
2. **Idempotency.** One transaction publishes `LATEST` and inserts `RUN#<UTC>` once. S3 writes require `If-None-Match: *`. A conflicting staged diff uses a content-hashed alternative key. Readers follow only the committed pointer. A failed transaction can leave an unreferenced object.
3. **Last-known-good recovery.** Transient fetch errors retry after 2 and 4 seconds. A conditional metadata update preserves signal, readings, publication time and artifact keys. An older failed attempt cannot mark a newer attempt stale. A missing head remains unavailable. A newer healthy publication clears staleness.

LIVE, WHIPSAW and canonical REPLAY have distinct partitions. Every interactive replay gets a MODE#FAULT_TEST partition with a UUID suffix and a 24-hour DynamoDB TTL for eventual cleanup. Identical sessions reuse the same immutable S3 weather artifacts. The public API accepts injected faults only for isolated replay sessions.

## What the model says

The [five unmodified Open-Meteo responses and checksums](packages/shared/src/fixtures/manifest.json) cover **10 Dec 2026, 05:30–08:30 IST**. Flip uses runs issued on 6–7 December. Whipsaw samples the 7, 8 and 9 December 00Z forecasts for that same morning, giving 5.11 → 1.68 → 4.90 cm at South Portal. These are daily samples. Sissu shows **1.26 → 1.54 → 0.56 cm** across the three Flip runs. The app shows a shared grid note only when Sissu and North Portal return identical grid coordinates. The three hourly amounts end at 01, 02 and 03 UTC. Temperatures use the minimum of those end-hour readings.

| Model initialization (UTC) | Manali | South Portal | North Portal | South air | Signal |
|---|---:|---:|---:|---:|---|
| 6 Dec 12Z | 0 cm | 0.28 cm | 1.05 cm | −1.7°C | CAUTION |
| 6 Dec 18Z | 0 cm | 4.27 cm | 2.87 cm | −1.6°C | HOLD |
| 7 Dec 00Z | 0 cm | 5.11 cm | 2.87 cm | −0.9°C | HOLD |

A checkpoint shows **AIR ≤ 0°C** when its latest modeled air low for the selected window is at or below 0°C, even with zero snowfall. This is a temperature cue. The app has no pavement or moisture sensors, and a warmer air forecast cannot rule out ice. See [National Weather Service winter driving guidance](https://www.weather.gov/media/aly/Safety/WinterDrivingSafety.pdf#page=2).

LIVE pins a six-hourly ECMWF initialization with a six-hour publication allowance. The 18Z and 00Z cycles target the morning starting at the next or current 00 UTC respectively. Later cycles target the following day. A cold start backfills two preceding runs and the workflow always compares three consecutive cycles for the same valid hours. A single snapshot has no measured revision. A same-cycle repair only inserts missing history and a run-specific comparison under `COMPARISON#<runTimeUtc>`. It leaves `LATEST` and its stale metadata untouched.

The badge explains the latest revision. The Dec 10 replay moves from **SINGLE RUN** to **VOLATILE FLIP** (+3.99 cm), then **HEAVY PORTAL SNOW** (5.11 cm after a +0.84 cm change). The three-run change remains +4.83 cm. The published reason is read from the archive without relabelling. New publications include versioned rules and SHA-256 digests of normalized inputs and decisions. The proof tab compares the selected window with the committed S3 diff. Legacy records without evidence are marked as such. The original replay JSON remains available alongside the re-evaluated publication.

GO windows with measurable changes between archived comparison runs are labeled **GO · PRIOR SWING**; **GO · STEADY** is reserved for zero measured snowfall swing. A single run has no observed comparison and is identified as such. Swing is a nonnegative path length, so it does not imply a direction or claim that prior forecasts predicted current conditions.

## Reproducible fixture backtest

Run `npm run evaluate:fixtures` to evaluate the archived Flip and Whipsaw scenarios and the captured Live comparison snapshots. The command regenerates [`docs/fixture-backtest.md`](docs/fixture-backtest.md) and its JSON summary. The Live capture is four crossing windows with three published normalized snapshots per window, fetched from the public endpoint on 18 Dec 2026. It preserves checkpoint weather values and UTC initialization strings; it is not a raw upstream ECMWF response or a full 90-hour archive. Results report lead time to first HOLD, history-aware versus latest-only divergence, and a ±0.5 cm threshold sensitivity sweep. **Archived fixtures only; no ground-truth road-closure labels.** This is a deterministic policy evaluation, not a safety or forecast accuracy study.

The property checks hold the revision trigger fixed when testing the effect of colder portal air. Colder air cannot relax the absolute cold threshold. Cooling only the latest run may reduce a separate warming-revision alert, so an unconditional monotonicity claim would conflict with corridor-1 rules.

**HOLD** takes precedence for portal snowfall ≥4 cm, an increase ≥3 cm in the latest revision, or portal snowfall ≥2 cm with minimum portal temperature ≤−4°C. **CAUTION** covers portal snowfall ≥1.5 cm, an increase ≥1 cm, an absolute temperature revision ≥3°C, or a portal minimum ≤−2°C. The remaining cases are **GO**. These are project heuristics. Check official road restrictions before travelling. PassShift cannot establish road clearance, observed snowfall or ice.

## Production Hardening Roadmap

Done in this stack:

- Static assets are served from private S3 through CloudFront with Origin Access Control (OAC).
- Demo test-bench mutation and fault controls are hidden in default production builds; only builds with `VITE_ENABLE_DEMO_CONTROLS=true` (such as the local fixture `--build`) expose them.
- Daily request and token counters are capped in DynamoDB by `DailyRequestCap` and `DailyTokenCap`, SSM kill switches gate optional Bedrock phrasing, Polly synthesis and hazard writes, and CloudWatch alarms cover API errors, Lambda errors/duration, DynamoDB throttling and daily budget caps.

Still open:

- Apply AWS WAF rules and require Cognito or IAM authorization on the public mutation, Copilot, hazard, audio and watch endpoints.
- Review S3 lifecycle rules so cached audio, replay sessions and archived evidence are retained or expired as intended.
- Add a stale-forecast CloudWatch alarm and confirm monthly billing alerting (for example an AWS Budget or a `us-east-1` Billing alarm).
- Run tests, frontend builds and SAM validation in GitHub Actions CI.

## Reproduce

Use Node.js 24, npm, AWS CLI v2 and SAM CLI. Commands below use PowerShell 7 from the repository root. Authenticate the `hackathon` profile using a deployment role. No credentials belong in frontend configuration.

```powershell
npm ci
npm test
npm run build
sam validate --lint --region ap-south-1 --profile hackathon
npm run sam:build
node scripts/verify-gate.mjs
```

The last command loads all six bundles, reads the fixtures and contacts Open-Meteo. The npm workspace supplies esbuild and dependencies even when SAM reports no package manifest in `backend/src`.

### Deploy and verify

The stack provisions AWS resources and exposes public, throttled HTTP routes. The schedule starts four workflows daily. Manual triggers, retries, logs, storage and traffic can consume credits. Check your plan before deploying. The template defaults to Node.js 24. See the [AWS runtime lifecycle](https://docs.aws.amazon.com/lambda/latest/dg/runtime-support-policy.html).

`EnableCloudFront` defaults to `true` to preserve existing distributions. Use `true` for the full release after AWS confirms account verification, and keep it `true` on stacks that already have CloudFront. If an update rolled back with the CloudFront verification error, wait for `UPDATE_ROLLBACK_COMPLETE` before retrying. [CloudFormation condition behavior](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/conditions-section-structure.html)

While verification is pending, check the existing stack before selecting the temporary guest-site path. Run both commands with the `hackathon` profile in `ap-south-1`.

```powershell
aws cloudformation describe-stacks --stack-name passshift --profile hackathon --region ap-south-1 --query 'Stacks[0].StackStatus' --output text
aws cloudformation list-stack-resources --stack-name passshift --profile hackathon --region ap-south-1 --query "StackResourceSummaries[?ResourceType=='AWS::CloudFront::Distribution'].[LogicalResourceId,ResourceStatus]" --output table
```

Set `$enableCloudFront = "false"` below only for a new guest stack or an existing guest stack with no active CloudFront distribution. Review the change set before accepting it. In this mode the change set should contain no CloudFront additions or removals. The HTTP API and its read-only site Lambda serve the private S3 `site/` prefix at the API URL. Once AWS clears verification, rerun with `$enableCloudFront = "true"` and use the new `SiteUrl`. Treat the CloudFront release gate as pending until that deployment and smoke check pass.

```powershell
$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $true
$env:AWS_PROFILE = "hackathon"
$env:AWS_REGION = "ap-south-1"
$enableCloudFront = "true"
sam deploy --confirm-changeset --no-fail-on-empty-changeset --parameter-overrides "EnableCloudFront=$enableCloudFront"
$stack = (aws cloudformation describe-stacks --stack-name passshift --output json | ConvertFrom-Json).Stacks[0]
$out = @{}
$stack.Outputs | ForEach-Object { $out[$_.OutputKey] = $_.OutputValue }
$apiUrl = $out.ApiBaseUrl
$siteUrl = $out.SiteUrl
$dest = "s3://$($out.BucketName)/site"
$env:VITE_API_BASE_URL = ""
npm run build
node scripts/verify-gate.mjs $apiUrl --proof
node scripts/verify-suite.mjs $apiUrl
aws s3 sync frontend/dist/assets "$dest/assets" --size-only --cache-control "public,max-age=31536000,immutable"
aws s3 sync frontend/dist "$dest" --exclude "assets/*" --cache-control "no-cache,max-age=0,must-revalidate"
Write-Output $siteUrl
```

Only publish the site after the gate and build succeed. The gate initializes missing canonical replay steps, runs a live ingest and checks a disposable replay with a 429 after 18Z, recovery at 00Z and a rejected older write. Bash users can run `bash scripts/verify-gate.sh "$apiUrl" --proof`.

Both serving modes use same-origin `/v1/*` API routes. `ApiBaseUrl` is the direct API endpoint for smoke checks. `SiteUrl` points to CloudFront in the full release and equals `ApiBaseUrl` in legacy mode. `SiteDistributionId` appears only in the full release. After uploading, open `SiteUrl` and confirm the page, its hashed assets, `/sw.js`, and the latest forecast load successfully.

For local UI work set `VITE_API_BASE_URL` to the API URL and run `npm run dev`. The default allowed origin is `http://localhost:5173`.

### Optional accounts

Accounts are off by default (`EnableAccounts=false`): the app runs guest-only and keeps trip state in browser `localStorage`. To enable Cognito accounts, deploy with `EnableAccounts=true`, `AccountSiteOrigin=https://<site-origin>` (the exact existing site origin, no trailing slash) and `AccountDomainPrefix=<unique-prefix>`. To add Google federation, set both `GoogleOAuthClientId` and `GoogleOAuthSecretId` (the ID of a Secrets Manager secret containing the Google `client_secret` JSON field). Build the frontend with `VITE_COGNITO_DOMAIN` (the hosted UI domain), `VITE_COGNITO_CLIENT_ID`, and `VITE_COGNITO_GOOGLE_ENABLED=true` when Google federation is configured. The frontend enables sign-in only when `VITE_COGNITO_DOMAIN` and `VITE_COGNITO_CLIENT_ID` are set.

### Optional AI and speech

Copilot phrasing and speech are opt-in. `EnableBedrock` with `BedrockModelId` (and optional `BedrockGuardrailId`/`BedrockGuardrailVersion`) enables Bedrock phrasing over the deterministic ground truth; `EnableCopilotAudio` with optional `PollyVoiceId`/`PollyEngine` enables Polly synthesis. Both default to `false`, so Copilot uses deterministic templates and returns no audio. The `/passshift/prod/ENABLE_BEDROCK` and `/passshift/prod/ENABLE_POLLY` SSM kill switches pause those paths; the `ENABLE_POLLY` switch gates Polly synthesis. Daily limits `DailyRequestCap` (default 2000) and `DailyTokenCap` (default 50000) are enforced in DynamoDB and emit `DailyBudgetCapExceeded` when reached. The monthly spend estimate is planning-only; this stack does not create a `us-east-1` Billing alarm.

### Local fixture preview

Run `node scripts/start-local-100x.mjs --port 4317 --build` to build the frontend and serve it with the local fixture API at `http://127.0.0.1:4317/`. The `--build` step sets `VITE_ENABLE_DEMO_CONTROLS=true`; default production builds omit it and hide the demo test-bench mutation and fault controls.

The fixture is for UI and workflow rehearsal, not a forecast or messaging service:

- Live mode uses shifted archived fixtures, not a fresh Open-Meteo fetch.
- Copilot replies are deterministic templates with a silent local `/clip.wav` clip, not Bedrock phrasing or Polly speech.
- Watch requests are local stubs: the test channel returns `TEST_SINK`, and a Live email request returns `CONFIRMATION_REQUIRED`, without sending any email.
- Hazards, counters, budgets, kill switches and `/api/system-health` are in-memory fixture values, not DynamoDB or AWS telemetry.

### HTTP contract

| Route | Input and result |
|---|---|
| `GET /v1/corridor/latest` | `mode=LIVE`, `REPLAY` or `WHIPSAW`, optional `replayId`. Returns the head and recent runs. Use `latest.comparisonRuns` for aligned hours. |
| `GET /v1/corridor/history` | Same scope, optional `limit=1..50`. Newest first. |
| `POST /v1/ingest/trigger` | JSON with `mode`, optional `runStep` (1–3), `replayId` (UUID v4), `injectFault` (429 or TIMEOUT as a string) or `simulateOutOfOrder` (boolean). Returns HTTP 202 and an execution ARN. |
| `GET /v1/artifact` | `key` must identify a snapshot or diff in the suite archive. Returns the JSON artifact. |
| `GET /v1/brief/audio` | `mode`, `lang=en\|hi` and optional `window` (0530-0830, 0830-1130, 1130-1430, 1430-1730). Five-minute S3 URL, key, cache flag and script. Optional `vehicle=2WD|4X4` applies the selected planning rule. Stale or started Live windows return HTTP 409. |
| `GET /v1/ingest/status` | URL-encoded `executionArn`. Check both execution status and output. A successful workflow may have preserved stale data or rejected an old run. |

After judging, use `sam delete --stack-name passshift --region ap-south-1 --profile hackathon` to remove the running stack. The versioned forecast bucket is retained. Review stored versions and CloudWatch logs separately.

[Credits and data license](CREDITS.md)
