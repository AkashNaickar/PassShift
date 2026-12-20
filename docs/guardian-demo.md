# PassShift Guardian demo — 80 seconds

**Open (as guest):** https://passshift.akashnaickar.dev/?tab=proof#prove-it<br>
**Historical DDMA order (paragraph 3):** https://cdn.s3waas.gov.in/s37647966b7343c29048673252e490f736/uploads/2026/12/17968090984914.pdf

## Timed shot list and plain voiceover

| Time | Shot / action | Plain voiceover |
|---|---|---|
| 0:00–0:08 | Open the URL as a guest. Land on **System & Proof** and click **Run AWS replay**. | Open PassShift as a guest, go to the proof section, and click Run AWS replay. |
| 0:08–0:23 | While the replay is running, show the isolated replay state and explain the DynamoDB watch for 10 Dec, 2WD, 05:30. | While it runs: this is an isolated replay. It watches the 10 December, 2WD, 05:30 window and records the change in its own DynamoDB partition. |
| 0:23–0:36 | Show the result: **CAUTION → HOLD**, portal snow **1.05 → 4.27 cm**, and the later **11:30** weather **GO** window. | The result moves from CAUTION to HOLD as portal snow goes from 1.05 to 4.27 centimetres. The later 11:30 weather window is GO. |
| 0:36–0:48 | Click **DDMA order paragraph 3** and show the original order PDF. Explain the tourist rule: 4×4, plus lodging, plus permission. | Even with better weather, the historical DDMA order restricts 2WD tourists. A 4×4 is required, along with advance lodging in Lahaul Valley and permission — subject to road conditions. |
| 0:48–0:56 | Expand **AWS receipt**. Show the **Execution ID** and **Digest**. | Expand the AWS receipt to see the real execution ID and the digest. |
| 0:56–1:09 | Switch to **Live → Trip planner**. Show the previously saved overnight trip, open **Watch trip with Bhalu**, and include the return confirmation. | Switching to the live Trip planner, here is the overnight trip we saved earlier. Open Watch trip with Bhalu and include the return confirmation. |
| 1:09–1:20 | Cut to the cropped Gmail historical test screenshot: an earlier manual SNS publication tied to a different execution ID. Crop below the execution ID, hide email addresses, and crop the unsubscribe footer. | This Gmail screenshot is a historical manual SNS test from an earlier receipt with a different execution ID. The public replay sends no email. |

## Guardrails

- **Opening:** guest view at `https://passshift.akashnaickar.dev/?tab=proof#prove-it`; click **Run AWS replay** once.
- **Replay values:** 10 Dec, 2WD, 05:30 IST; portal snow **1.05 → 4.27 cm**; **CAUTION → HOLD**. Later **11:30** weather is **GO**.
- **DDMA paragraph 3:** historical notice only — 2WD tourists restricted; 4×4 conditional on **advance Lahaul Valley lodging, permission, and road conditions**. Never call it a total closure or current travel clearance.
- **AWS receipt:** expand the receipt and show the **Execution ID** and **Digest**.
- **Live Trip planner:** switch to Live, show the previously saved overnight trip, and cover the return confirmation in **Watch trip with Bhalu**.
- **Gmail screenshot:** historical manual SNS test from an earlier receipt with a **different execution ID**. Keep the old execution ID visible, crop below it, hide all email addresses, crop the unsubscribe footer, and state that replay sends no email.
- **No Audit & Proof:** do not use the Audit & Proof 3-run flow.
- **Live source:** unverified; do not claim live forecast or road access is verified.
