# Winter Hacks credits

## AI Coding Tools Used

- Codex / GPT-6.3 Astra — local environment setup, repository scaffolding, and project skills.
- Codex - forecast normalization, tests, SAM infrastructure, backend handlers, React interface, original schematic mountain illustration, deployment, and verification.
- OpenCode / DeepSeek V4.1 Flash - 100X deterministic domain engine, scenario replays, corridor map, canvas Snow Lens, copilot verifier, BLE simulator, FinOps walkthrough, tests and Playwright E2E suite.

## Third-Party Libraries & APIs

- [ECMWF](https://www.ecmwf.int/) IFS forecasts via [Open-Meteo Single Runs](https://open-meteo.com/en/docs/single-runs-api), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). PassShift sums hourly snowfall and compares temperatures and 10 m wind gusts for four fixed crossing windows. The [fixture manifest](packages/shared/src/fixtures/manifest.json) records the five archived requests and SHA-256 checksums.
- [Lahaul and Spiti district administration](https://hplahaulspiti.nic.in/) [travel advisory](https://hplahaulspiti.nic.in/travel-advisory/) and [daily road report notice](https://hplahaulspiti.nic.in/notice/daily-status-of-road-report/), plus a reviewed DDMA Lahaul & Spiti public safety consultation dated 9 Dec 2026 ([original PDF](https://cdn.s3waas.gov.in/s37647966b7343c29048673252e490f736/uploads/2026/12/17968090984914.pdf), SHA-256 `d5b968fea2abee95d45aef80ac80e0090581ad9ee925fb0adcf49a8f3a45b9d4`). The original PDF was not accessible via this tool; REPLAY marks it verified only when a server-side fetch of the fixed URL matches the pinned SHA-256. Its paragraph 3 is used only for historical tourist crossings on 10 Dec 2026: tourist traffic on the Koksar–Sissu–Atal Tunnel route from 9 Dec 16:00 IST through 11 Dec required 4x4 AND a valid advance hotel or homestay booking in Lahaul Valley, subject to road conditions and administration permission. 2WD restricted, 4x4 conditional; not a total closure and never an automatic clearance.
- [AWS SDK for JavaScript v3](https://github.com/aws/aws-sdk-js-v3) for DynamoDB, S3, Step Functions, SSM Parameter Store, [Amazon Polly](https://aws.amazon.com/polly/), [Amazon Bedrock Runtime](https://aws.amazon.com/bedrock/) and [Amazon SNS](https://aws.amazon.com/sns/). Aditi (standard) and Kajal (neural) read deterministic English and Hindi scripts. S3 presigned URLs expire after five minutes. [AWS SAM](https://github.com/aws/aws-sam-cli) for infrastructure and packaging.
- Copilot phrasing: [Amazon Bedrock](https://aws.amazon.com/bedrock/) Nova 2 Lite (`global.amazon.nova-2-lite-v1:0`) is the configured primary provider with Guardrails; the demo shows [Groq](https://console.groq.com/docs/models) `openai/gpt-oss-20b` as the verified fallback when Bedrock is unavailable or its wording fails verification. Both providers are subject to the deterministic numeric and verdict verifier; unverified wording falls back to deterministic templates.
- [Web Bluetooth API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Bluetooth_API) Environmental Sensing Service (`0x181A`: temperature `0x2A6E`, humidity `0x2A6F`, pressure `0x2A6D`) with a reference ESP32 / BME280 sketch in `hardware/esp32_passshift_ble.ino`; the Adafruit BME280 Arduino library is referenced only inside that optional hardware sketch.
- [Playwright](https://playwright.dev/) (`@playwright/test`) for the deterministic local-fixture E2E journey at desktop 1440×900 and mobile 390×844.
- API Gateway and Lambda serve the private S3 site. Amazon CloudWatch dashboards and alarms use [AWS SDK for JavaScript v3](https://www.npmjs.com/package/@aws-sdk/client-cloudwatch) for alarm status. AWS X-Ray traces requests. Amazon SQS receives failed EventBridge deliveries.
- [Amazon Cognito](https://aws.amazon.com/cognito/) for optional email account sign-in and [Google OAuth](https://developers.google.com/identity/protocols/oauth2) for optional federated sign-in.
- [TypeScript](https://www.typescriptlang.org/), [Zod](https://zod.dev/), [Vitest](https://vitest.dev/) and [esbuild](https://esbuild.github.io/) for strict types, input validation, automated tests and Lambda bundles.
- [fast-check](https://fast-check.dev/) for property-based invariant testing of shared forecast and publication logic.
- [React](https://react.dev/), [Vite](https://vite.dev/), [Tailwind CSS](https://tailwindcss.com/) and [Lucide](https://lucide.dev/) for the interface, styling and icons.
- [Plus Jakarta Sans](https://fontsource.org/fonts/plus-jakarta-sans) (UI and headings), [Manrope](https://fontsource.org/fonts/manrope) (legacy styles), [JetBrains Mono](https://fontsource.org/fonts/jetbrains-mono) (technical metadata) and [Noto Sans Devanagari](https://fontsource.org/fonts/noto-sans-devanagari), distributed by Fontsource under the SIL Open Font License.
- [ESLint](https://eslint.org/) and [typescript-eslint](https://typescript-eslint.io/) for linting.

## Photography

- Welcome background photograph: [Poon Hill-46-erstes Licht-2013-gje.jpg](https://commons.wikimedia.org/wiki/File:Poon_Hill-46-erstes_Licht-2013-gje.jpg) by Gerd Eichmann, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), via Wikimedia Commons. Resized to 2560×1503 and displayed with a dark gradient scrim and CSS color filter on the welcome screen.

## Open-Source Starter Code / References

Road status and contact links use the [Lahaul and Spiti district administration](https://hplahaulspiti.nic.in/road-status/). The corridor advisory endpoint returns official links marked `UNVERIFIED`; no automatic road clearance is inferred.

No starter template. Checkpoint coordinates, reference elevations and decision thresholds come from the PassShift project brief.
