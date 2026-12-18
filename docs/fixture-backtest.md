# Archived fixture backtest

*Archived fixtures only; no ground-truth road-closure labels*

Counts use vehicle × window × model-run evaluations. HOLD lead time is measured from the first model initialization issuing a HOLD to the start of its earliest affected crossing window in IST. Latest-only suppresses revision inputs. Sensitivity shifts the five corridor-1 snow cutoffs together while 2WD overlay thresholds stay fixed.

| Scenario | Crossing date (IST) | First HOLD lead (hours) | Latest-only divergence | −0.5 cm | Baseline | +0.5 cm |
| --- | --- | ---: | ---: | --- | --- | --- |
| Flip | 2026-12-10 | 78 | 0/24 | 0 changed, 4 HOLD | 0 changed, 4 HOLD | 0 changed, 4 HOLD |
| Whipsaw | 2026-12-10 | 72 | 1/24 | 0 changed, 5 HOLD | 0 changed, 5 HOLD | 1 changed, 5 HOLD |
| Captured Live | 2026-12-19 | 30 | 0/24 | 1 changed, 2 HOLD | 0 changed, 1 HOLD | 0 changed, 1 HOLD |

Captured LIVE at 2026-12-18T18:02:49Z. [Forecast source](https://qkspp448r5.execute-api.ap-south-1.amazonaws.com/v1/corridor/latest?mode=LIVE)
