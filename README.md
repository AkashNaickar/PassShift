<h1 align="center">PassShift</h1>
<p align="center"><strong>When should you drive through the mountains?</strong><br>
PassShift compares three forecasts at five points along the route to help you decide whether to leave now or wait.</p>
<p align="center"><a href="https://passshift.akashnaickar.dev/"><strong>Open PassShift</strong></a> · <a href="https://passshift.akashnaickar.dev/?mode=flip&amp;window=0530&amp;vehicle=2wd">Replay 10 December</a> · <a href="https://passshift.akashnaickar.dev/?tab=proof#prove-it">Run the AWS proof</a></p>

<p align="center">
  <a href="https://passshift.akashnaickar.dev/"><img alt="Live on AWS ap-south-1" src="https://img.shields.io/badge/Live_on_AWS-ap--south--1-0f766e"></a>
  <img alt="Bedrock Nova 2 Lite and Guardrails configured" src="https://img.shields.io/badge/Bedrock-Nova_2_Lite_%2B_Guardrails_configured-375778">
  <a href=".github/workflows/ci.yml"><img alt="522+ tests in CI" src="https://img.shields.io/badge/CI-522%2B_tests-0f766e"></a>
  <img alt="Estimated idle cost $0.34 per month" src="https://img.shields.io/badge/Idle_estimate-%240.34%2Fmo-375778">
  <a href="template.yaml"><img alt="AWS SAM IaC" src="https://img.shields.io/badge/AWS_SAM-IaC-0c1626"></a>
</p>

<p align="center">
  <a href="https://www.youtube.com/watch?v=PveL6uMlLdw"><img src="docs/screenshots/gulaba-traffic.jpg" width="640" alt="Watch PassShift on YouTube. Cars queued on a snow-lined road at Gulaba near Manali."></a><br>
  <a href="https://www.youtube.com/watch?v=PveL6uMlLdw"><strong>▶ Watch the demo · 2:56</strong></a> · <a href="docs/demo-script.md">Chapters</a> · <a href="docs/decision-study/README.md">Forecast study</a>
</p>
<p align="center"><small><em>Traffic at Gulaba near Manali, 10 May 2014 · Photo by <a href="https://commons.wikimedia.org/wiki/File:Traffic_Jam_-_Leh%E2%80%93Manali_Highway_-_Gulaba_-_Kullu_2014-05-10_2346.JPG">Biswarup Ganguly</a> · <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>.</em></small></p>

## Clear in town, heavy snow higher up the road

A family planning a winter drive checks the weather in town. No snow. But their route climbs more than 1,000 metres to a mountain tunnel, and the forecast there has changed overnight. Checking the town again would still show zero.

PassShift focuses on the road from Manali to Sissu through the Atal Tunnel in the Indian Himalayas. It tracks how much the snow forecast changes for the same three-hour window and recommends a crossing time for your vehicle.

**More than 1,000 tourist vehicles** were stranded between the Atal Tunnel and Sissu in [December 2026](https://www.hindustantimes.com/cities/chandigarh-news/amid-heavy-snowfall-1-000-vehicles-cleared-black-ice-threat-near-atal-tunnel-101796584906125.html). Snow blocked NH-3 and black ice made the approaches slippery. Manali police and the Border Roads Organisation helped evacuate drivers. [Earlier winter rescues](https://www.tribuneindia.com/news/himachal/himachal-over-350-vehicles-stranded-after-heavy-snowfall-near-atal-tunnel-evacuated/amp) show how often this stretch can trap traffic.

Across 112 crossing windows, we found 15 with at least 1 cm of snow forecast at a tunnel entrance. [In 14 of those 15](docs/decision-study/README.md), the town forecast showed zero.

### What happened on 10 December

On 10 December 2026, the Atal Tunnel corridor was an access question, not just a weather question. A **9 December DDMA Lahaul & Spiti public safety consultation (paragraph 3)** covered tourist traffic on the Koksar–Sissu–Atal Tunnel route from **9 December 16:00 IST through 11 December**: crossings required a **4×4 vehicle and a valid advance hotel or homestay booking in Lahaul Valley**, subject to road conditions and administration permission. **2WD tourist traffic was restricted; 4×4 was conditional** — not clearance, and not a total closure. This is historical context only.

The forecast risk was local. For the **05:30–08:30 IST** window on 10 December, **Manali stayed at 0 cm** of forecast snow while **South Portal rose from 0.28 cm to 5.11 cm** across the 6 Dec 12Z → 7 Dec 00Z runs. For a **2WD Hatchback**, that same window moved **CAUTION → HOLD**. A town-only forecast hid the portal risk; PassShift makes the revision visible before departure. Always check [official district road status](https://hplahaulspiti.nic.in/road-status/).

## What PassShift does

- **Revision-aware corridor view.** Aligns three consecutive ECMWF runs over five checkpoints and four 3-hour IST windows; ranks crossing windows, checks round trips and explains the deciding trigger for 2WD Hatchback, 2WD SUV, Local 4×4 and 4×4 + Chains.
- **Execution evidence.** Shows the execution ARN, DynamoDB publication fence, committed S3 snapshot/diff keys, retries and last-known-good recovery. LIVE, REPLAY and WHIPSAW are separate partitions; simulated scenarios are labelled.
- **Dispatch and cached speech.** Deterministic rules build ground truth. Bedrock Nova 2 Lite (`global.amazon.nova-2-lite-v1:0`) phrases under a versioned Guardrail, then Groq (`openai/gpt-oss-20b`) is tried on provider failure or a rejected numeric check. A numeric and verdict verifier accepts only grounded wording; otherwise deterministic templates answer. Polly speech is opt-in and cached in S3.

## Screenshots

| Live decision board | 10 Dec forecast flip |
|---|---|
| ![PassShift live forecast and best crossing window](docs/screenshots/live.png) | ![10 Dec forecast revision at Atal Tunnel South Portal](docs/screenshots/flip.png) |
| **Dispatch provider trace** | **AWS execution proof** |
| ![Dispatch provider trace with grounded answer and verification trace](docs/screenshots/dispatch.png) | ![Step Functions execution, DynamoDB fence and S3 artifact proof](docs/screenshots/proof.png) |

> **Live AI status** · The Mumbai account has zero Nova inference quota. Dispatch shows the attempted model and requested Guardrail, then identifies Groq when it supplies a verified reply. A Guardrail block returns a rule-based answer directly.

## Study: what a town forecast misses

An offline, hash-checked four-week study compares archived ECMWF runs and both vehicle policies. Full method and tables: [docs/decision-study/README.md](docs/decision-study/README.md).

| Measure | Result |
|---|---|
| Scope | **112** crossing windows (21 Nov–18 Dec 2026, 28 days) × 2 vehicle policies = **224** paired comparisons |
| Conditional finding | Of **15 windows** with at least **1 cm** forecast snow at either portal, **14 had zero forecast snow at Manali**, clustered on **6 dates** |
| Manali-alone GO (2WD) | On **103** windows where Manali alone suggested GO for 2WD, PassShift returned **48 GO, 42 CAUTION, 13 HOLD** |
| Value of history | Revision history changed **6 of 224** verdicts and changed the primary explanation alone in **12 more** |

In 14 of 112 windows Manali had zero forecast snow while at least one portal had 1 cm or more; equivalent wording is **14 of 15** portal-snow windows. The 1 cm cutoff is the existing 2WD snow-advisory threshold. **This is a conditional frequency, not a weather-service error rate.** The weather comparison measures forecast disagreement; it does not establish road clearance, safety or observed closure accuracy. Reproduce with `npm run evaluate:study`; case-level data: [cases.csv](docs/decision-study/cases.csv) · [manifest.json](docs/decision-study/manifest.json).

## Architecture

```mermaid
flowchart LR
  U["Browser"] --> DOM["ACM certificate + regional API Gateway custom domain<br/>passshift.akashnaickar.dev"]
  DOM --> API["API Gateway HTTP API · ForecastApi<br/>$default stage · 17 routes"]
  API -->|"4 static routes"| SITE["SiteFunction · X-Ray"]
  SITE -->|"site/* prefix"| S3[("S3 ForecastBucket<br/>versioned · SSE AES256 · public access blocked")]
  API -->|"13 API routes"| FN["ApiFunction · X-Ray"]

  EB["EventBridge rule<br/>rate(6 hours)"] -->|"LIVE · retries x3"| SF["Step Functions Standard<br/>PassShiftIngestStateMachine · X-Ray"]
  EB -.->|"undelivered event"| DLQ["SQS IngestDeliveryDLQ<br/>SSE · 4-day retention"]
  SF --> FETCH["FetchForecast"] -->|"valid snapshot"| ARCH["ArchiveSnapshot"] --> PUB["ComputeAndPublish"]
  FETCH -->|"LIVE"| OM["Open-Meteo Single Runs<br/>ECMWF"]
  FETCH -->|"REPLAY / WHIPSAW"| FIX["Archived fixtures"]
  FETCH -.->|"upstream failure"| STALE["MarkStaleLkg"]
  STALE -.->|"LIVE recovery waits<br/>15 / 30 / 60 min"| FETCH
  ARCH -->|"If-None-Match"| S3
  PUB -->|"conditional transaction"| DDB[("DynamoDB PassShiftTable<br/>on-demand · TTL · Streams")]
  PUB -->|"immutable evidence"| S3
  STALE -->|"metadata only"| DDB

  FN -->|"read / write"| DDB
  FN -->|"archive reads + audio cache"| S3
  FN -->|"template base"| DET["Deterministic templates"]
  FN -->|"gated phrasing"| BR["Bedrock Nova 2 Lite<br/>global.amazon.nova-2-lite-v1:0<br/>+ versioned Guardrail"]
  BR -->|"candidate"| VER["Numeric + verdict verifier"]
  BR -->|"provider error or verifier rejection"| GROQ["Groq · openai/gpt-oss-20b"]
  GROQ -->|"candidate"| VER
  VER -->|"rejected / unavailable"| DET
  VER -->|"verified reply"| FN
  DET --> FN
  FN -->|"gated speech"| POLLY["Polly SynthesizeSpeech"] -->|"hash-addressed cache"| S3

  DDB -->|"Streams filter: SK = LATEST"| ALERT["AlertEvaluator"] --> SNS["SNS WatchTopic"]
  ALERT -->|"WATCH rows"| DDB
  FN -->|"StartExecution / poll"| SF
  FN -->|"kill switches + Groq key"| SSM["SSM Parameter Store<br/>3 switches + data"]
  FN -->|"alarm status"| CW["CloudWatch<br/>8 alarms + dashboard"]
  SF -.->|"traces"| CW
```

Live flags are `EnableCloudFront=false` and `EnableAccounts=false`: the custom domain uses a regional ACM certificate and API Gateway custom-domain binding (managed outside `template.yaml`), `SiteFunction` serves the SPA from private S3, and no CloudFront distribution or Cognito/account resources are active. Source: [template.yaml](template.yaml) · [statemachine/ingest.asl.json](statemachine/ingest.asl.json).

## AWS service matrix (live stack)

| Service / resource | Live configuration | Role |
|---|---|---|
| **ACM + API Gateway custom domain** | Regional ACM certificate; `passshift.akashnaickar.dev` → `ForecastApi` (`$default`); binding is outside `template.yaml` | HTTPS entry; no CloudFront distribution |
| **API Gateway HTTP API** | `ForecastApi`, `$default` stage, CORS pinned to `AllowedOrigin`, throttling 50 burst / 25 rps default plus route limits; **17 routes** | Same-origin static site + API; optional `AccountApi` inactive |
| **Lambda (7)** | `nodejs24.x`, `arm64`, 256 MB, 30 s (`FetchForecast` 45 s), X-Ray Active: `SiteFunction`, `ApiFunction`, `FetchForecastFunction`, `ArchiveSnapshotFunction`, `ComputeAndPublishFunction`, `MarkStaleLkgFunction`, `AlertEvaluatorFunction` | Static SPA, read/write API, ingest workflow, stream alerts; `AccountProfileFunction` inactive |
| **Step Functions** | Standard `PassShiftIngestStateMachine`, X-Ray enabled, 7,800 s timeout; `FetchForecast → ArchiveSnapshotToS3 → ComputeAndPublish`; upstream failure → `MarkStaleLkg` with LIVE recovery waits 15/30/60 min (max 3) | One pinned ECMWF run per execution; atomic publish or last-known-good (LKG) preservation; retry backoff 2 s, 4 s |
| **EventBridge** | Rule `rate(6 hours)`, enabled, input `{"mode":"LIVE"}`, retries 3, max event age 3,600 s; scheduler role starts only the state machine | Schedules ingestion four times daily; undelivered events go to the DLQ |
| **SQS** | `IngestDeliveryDLQ`, SSE enabled, 4-day retention (345,600 s); queue policy scoped to the EventBridge rule ARN | Captures undelivered scheduled ingests; `IngestDeliveryAlarm` watches queue depth |
| **S3** | `ForecastBucket` (`Retain`): versioning enabled, SSE AES256, all public access blocked, CORS pinned to the live domain; lifecycle expiry: replay-session diffs and quarantine 14 d, `audio/` 30 d (noncurrent 14 d), expired delete markers removed | `site/`, snapshots, diffs, quarantine and hash-addressed Polly audio cache |
| **DynamoDB** | `PassShiftTable`, on-demand, PK/SK single table, TTL `expiresAt`, Streams `NEW_AND_OLD_IMAGES` | `LATEST`, run history, replay partitions, watches, cooldowns, hazards, daily budget and cache counters; conditional publication fence |
| **DynamoDB Streams → Lambda** | Event source `PublicationStream`: `TRIM_HORIZON`, batch 10, max retries 3, `ReportBatchItemFailures`, filter `SK = LATEST` | `AlertEvaluatorFunction` evaluates watches and publishes changes |
| **SNS** | `WatchTopic` | Email watch notifications from `AlertEvaluator`; `ApiFunction` subscribes email endpoints |
| **Polly** | `SynthesizeSpeech` (Kajal neural default; voice/engine overridable), gated by `EnableCopilotAudio` + `ENABLE_POLLY` | Brief and Copilot speech cached under `audio/` with 5-minute presigned playback |
| **Amazon Bedrock** | `global.amazon.nova-2-lite-v1:0` via Converse; versioned `DispatchGuardrail` + `DispatchGuardrailVersion` (denies unverified road-clearance claims plus content filters), active with `EnableBedrock=true` | Guarded phrasing over deterministic ground truth; IAM scoped to inference profiles, `amazon.nova-*` and the guardrail |
| **Groq (external API)** | `openai/gpt-oss-20b`, active with `EnableGroq=true`; API key read from SSM `/passshift/prod/GROQ_API_KEY` (not created by `template.yaml`) | Fallback phrasing after provider failure or numeric rejection; still verified, else deterministic fallback |
| **SSM Parameter Store** | 3 runtime switches: `/passshift/prod/ENABLE_BEDROCK`, `ENABLE_POLLY`, `ENABLE_HAZARD_WRITES`; plus `/passshift/prod/ALARM_NAMES` (8-alarm inventory); `/passshift/prod/GROQ_API_KEY` read at runtime | Toggle paid/sensitive paths without deploy; alarm lookup; Groq access |
| **CloudWatch** | **8 alarms**: `IngestFailuresAlarm`, `LambdaErrorsAlarm`, `IngestDeliveryAlarm`, `Api5xxAlarm`, `Api4xxAlarm`, `LambdaDurationAlarm`, `DynamoDbThrottleAlarm`, `DailyBudgetCapAlarm`; dashboard `passshift-ap-south-1` | Structured logs and operational alarms; no monthly billing alarm |
| **X-Ray** | Active tracing on all 7 Lambdas and the Standard workflow; API surfaces the invocation root trace via `/api/system-health` | End-to-end request and workflow tracing |
| **IAM** | SAM execution roles and scoped inline policies: S3 prefixes, DynamoDB keys, `/passshift/prod/*` SSM, Bedrock profiles/`amazon.nova-*`/guardrail, Polly, SNS email subscribe, Step Functions start/describe, `cloudwatch:DescribeAlarms`; EventBridge role limited to `states:StartExecution` | Least-privilege runtime and scheduling access |
| **Not active (conditional)** | CloudFront OAC/distribution/function/headers/cache/bucket policy (`EnableCloudFront=false`); Cognito user pool/domain/client/Google IdP, `AccountApi` (`/v1/me`), `AccountProfileTable`, `AccountProfileFunction` (`EnableAccounts=false`) | No CloudFront or account resources in the live stack |

<details>
<summary><strong>All 17 ForecastApi routes (13 ApiFunction + 4 SiteFunction)</strong></summary>

- **SiteFunction (4):** `GET /` · `GET /pass.svg` · `GET /assets/{file}` · `GET /{file}`
- **ApiFunction (13):** `POST /api/copilot` · `GET /api/hazards` · `POST /api/hazards` · `GET /api/system-health` · `GET /v1/corridor` · `POST /v1/watches` · `GET /v1/brief/audio` · `GET /v1/artifact` · `GET /v1/corridor/artifact` · `GET /v1/corridor/latest` · `GET /v1/corridor/history` · `POST /v1/ingest/trigger` · `GET /v1/ingest/status`

</details>

## Reproduce locally

Prerequisites: Node.js 24 (CI runs Node.js 22), npm, AWS CLI v2 and SAM CLI. Run from the repository root. At verification, **331 backend + 199 frontend tests** passed locally; [CI](.github/workflows/ci.yml) reruns the study check, both test suites and the production build on pushes and pull requests.

```powershell
npm ci
npm test                     # backend Vitest suite
npx vitest run frontend/src  # frontend Vitest suite
npm run build                # typecheck, lint, frontend production build
```

The React app can run against a deployed API with `$env:VITE_API_BASE_URL = "https://<api-id>.execute-api.ap-south-1.amazonaws.com"` and `npm run dev`; the default allowed local origin is `http://localhost:5173`. For a labelled offline fixture preview, run `node scripts/start-local-100x.mjs --port 4317 --build` and open `http://127.0.0.1:4317/`.

## Deploy the Mumbai stack

Stack `passshift`, region `ap-south-1` (Mumbai), profile `hackathon`, using the live guest-site configuration (`EnableCloudFront=false`, `EnableAccounts=false`) and guarded AI/speech enabled.

```powershell
$env:AWS_PROFILE = "hackathon"
$env:AWS_REGION = "ap-south-1"

sam validate --lint --profile hackathon --region ap-south-1
npm run sam:build
sam deploy --stack-name passshift --region ap-south-1 --profile hackathon `
  --confirm-changeset --no-fail-on-empty-changeset --capabilities CAPABILITY_IAM --resolve-s3 `
  --parameter-overrides `
    EnableAccounts=false EnableCloudFront=false EnableGroq=true EnableCopilotAudio=true AllowedOrigin=https://passshift.akashnaickar.dev `
    EnableBedrock=true BedrockModelId=global.amazon.nova-2-lite-v1:0 DailyTokenCap=250000
```

When `EnableGroq=true`, create `/passshift/prod/GROQ_API_KEY` as a SecureString in SSM Parameter Store first. After deployment, build and upload the site, then run the real-AWS gate:

```powershell
$stack = (aws cloudformation describe-stacks --stack-name passshift --profile hackathon --region ap-south-1 --output json | ConvertFrom-Json).Stacks[0]
$out = @{}
$stack.Outputs | ForEach-Object { $out[$_.OutputKey] = $_.OutputValue }
$apiUrl = $out.ApiBaseUrl
$dest = "s3://$($out.BucketName)/site"

$env:VITE_API_BASE_URL = ""
npm run build
node scripts/verify-gate.mjs $apiUrl --proof

aws s3 sync frontend/dist/assets "$dest/assets" --profile hackathon --region ap-south-1 --size-only --cache-control "public,max-age=31536000,immutable"
aws s3 sync frontend/dist "$dest" --profile hackathon --region ap-south-1 --exclude "assets/*" --cache-control "no-cache,max-age=0,must-revalidate"
Write-Output $out.SiteUrl
```

`$out.SiteUrl` is the API URL when CloudFront is disabled. Attach the ACM certificate and API Gateway custom domain for `passshift.akashnaickar.dev` separately, then smoke-test the custom domain. The gate initializes missing canonical replay steps, checks a live ingest, proves LKG recovery and out-of-order rejection in isolated replay partitions, and should pass before publishing the new site.

## Known Limits

- **Planning heuristic, not clearance.** GO / CAUTION / HOLD are deterministic planning rules, not checkpoint policy. The default **2WD Hatchback** and other vehicle profiles cannot establish pavement conditions, ice, official road status or permission to cross; ice is a possibility, never a diagnosis. Always verify [district road status](https://hplahaulspiti.nic.in/road-status/).
- **Study scope.** The 14-of-15 result is conditional on portal forecast snow ≥1 cm and uses archived daily 00 UTC runs; production LIVE uses six-hourly cycles. The study compares forecasts and planning rules, not observed road closures, safety outcomes or weather-service accuracy. A separate selected road-report sample cannot estimate detection rate, lead time or safety benefit.
- **AI is phrasing only.** Bedrock and Groq never supply weather numbers or verdicts; candidates failing the numeric/verdict verifier or guardrail fall back. Groq requires an external API and the out-of-band SSM key. Daily budget caps are enforced in DynamoDB, and the `$0.34/mo` idle estimate excludes usage and is a planning figure, not an AWS bill or spending cap.
- **No public fault bench.** The live production build has **no active fault-injection test bench**: fault, out-of-order fence and concurrent-race controls stay hidden unless a local fixture build sets `VITE_ENABLE_DEMO_CONTROLS=true`. Real AWS fault/LKG/fence checks are exercised through `scripts/verify-gate.mjs <ApiBaseUrl> --proof` using isolated replay partitions.
- **Guest-only, no CloudFront.** The live stack runs guest-only (`EnableAccounts=false`, trips in browser `localStorage`) and without CloudFront (`EnableCloudFront=false`); only 7 Lambdas are active. The ACM/custom-domain binding is not declared in `template.yaml`, so a fresh deployment produces an API URL and needs the domain attached separately.
- **Operational coverage.** There is no monthly AWS Budget or `us-east-1` billing alarm; the 8 alarms cover ingestion, Lambda, API, DynamoDB, delivery and daily caps. Email watch delivery, signed-in sync and offline audio playback are outside the automated gate. CI runs study regeneration, both test suites and the build; SAM validation, deployment and `verify-gate --proof` remain manual AWS steps.

## AI tools used & data

- **Codex (OpenAI)** — repository setup, forecast normalization, SAM infrastructure, backend handlers, React interface, original schematic art, deployment and AWS verification.
- **DeepSeek V4.1 Flash via OpenCode** — deterministic domain engine, scenario replays, corridor map, Snow Lens, Copilot verifier, BLE simulator, FinOps/architecture walkthrough, tests, Playwright E2E and README maintenance.
- **Data** — ECMWF IFS forecasts via Open-Meteo Single Runs (CC BY 4.0); Lahaul & Spiti district administration advisories. Libraries, licenses and full credits: [CREDITS.md](CREDITS.md).
