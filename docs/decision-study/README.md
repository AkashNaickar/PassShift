# Does the crossing recommendation change?

From 2026-11-21 through 2026-12-18, the study covers 112 distinct crossing windows over 28 days. Applying both vehicle policies gives 224 paired comparisons. These cases share weather and overlapping model cycles.

**Weather comparison.** The separate [road report sample](road-reports.json) matches selected media reports of closures or 4×4 restrictions to the same local date for 2WD tourists. No assumptions are made about hours, unreported days, traction or crashes. See [method and exclusions](road-method.md).

| Inputs | GO | CAUTION | HOLD | PassShift stricter | PassShift milder | GO to HOLD |
|---|---:|---:|---:|---:|---:|---:|
| Manali | 206 | 15 | 3 | 106 | 2 | 21 |
| Manali + Sissu | 74 | 142 | 8 | 24 | 37 | 1 |
| Latest portal forecast | 105 | 98 | 21 | 6 | 0 | 0 |
| PassShift with revisions | 103 | 96 | 25 | 0 | 0 | 0 |

The last three columns compare PassShift with the policy on that row. GO to HOLD is a subset of stricter cases.

## Findings

- In 14 of 112 windows Manali had zero forecast snow while at least one portal had 1 cm or more.
- Of 15 windows with at least 1 cm at either portal, 14 had zero at Manali. These cluster on 6 dates. The 1 cm cutoff is the existing 2WD snow advisory threshold. This is a conditional frequency, not a weather service error rate.
- 2WD had 103 GO verdicts under the Manali proxy. PassShift returned 48 GO, 42 CAUTION and 13 HOLD on those same windows.
- 4X4 had 103 GO verdicts under the Manali proxy. PassShift returned 55 GO, 40 CAUTION and 8 HOLD on those same windows.
- Revision history changed 6 of 224 verdicts and changed the primary explanation alone in 12 more.
- Switching between 2WD and 4Ã—4 changed 12 of 112 verdicts.
- In 59 of 92 non-GO cases with a later slot, a later window on the same day had a less restrictive forecast for that vehicle. HOLD to CAUTION counts.
- 32 cases reached HOLD at least once in the three sampled runs. Median time from first such model initialization to crossing start was 48 hours. This includes subsequently reversed forecasts and ignores publication latency.
- Lowering all five base snow thresholds by 0.5 cm changed 6 verdicts. Raising them by 0.5 cm changed 4. The 2WD overlay stayed fixed.

## Method

Each crossing uses the three preceding daily 00 UTC forecasts. Only the last supplies current conditions. The earlier two supply history at the Whipsaw replay cadence. Production Live runs every six hours. The rule engine compares the last two runs for changes. No later forecasts enter the decision.

All four policies use corridor-1 and the same vehicle overlay. Manali alone and the two endpoints are controlled proxies using maximum snow and minimum air temperature at those locations. They do not represent another app. The latest portal policy uses the two actual tunnel portals. PassShift also checks revisions across all five locations.

All 30 source runs are required. Missing, malformed or misaligned inputs stop generation. Each date contributes the four three-hour windows beginning at 05:30 IST. Run npm run evaluate:study offline to verify the source hashes and regenerate this report, the [case-level CSV](cases.csv) and the in-app summary.

Source â€” [ECMWF IFS forecasts via Open-Meteo](https://open-meteo.com/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Manifest and source URLs](manifest.json). Raw responses are gzip-compressed. Window aggregates and verdicts are derived by PassShift.
