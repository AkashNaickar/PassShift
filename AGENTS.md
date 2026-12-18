# Winter Hacks

## Stack & Commands

PassShift uses AWS SAM with profile `hackathon` in `ap-south-1` (Mumbai).

- Build — `npm ci`, `npm run build`, `npm run sam:build`
- Test — `npm test` and `node scripts/verify-gate.mjs <ApiBaseUrl> --proof` for real AWS
- Deploy — `sam validate --lint --profile hackathon --region ap-south-1`, then `sam deploy` and the site upload in README.md

## Vertical Slice Rule

Never start feature N+1 until feature N is deployed and verified end-to-end on real AWS.

## AWS Free Tier & Cost Guardrails

- Use Lambda, DynamoDB on-demand, S3, EventBridge, Step Functions, Amplify, and the Strands Agents SDK as needed.
- Check Free Tier eligibility and usage limits before deployment.
- Never provision NAT Gateways, always-on RDS, OpenSearch domains, or GPU instances.

## Amazon Engineering Bar

- Define all infrastructure as code with SAM or CDK. Grant least-privilege IAM permissions.
- Emit structured JSON logs. Never hardcode secrets or include them in logs.
- Make concurrent state mutations idempotent and use conditional writes to prevent lost updates.

## Real Data & Demo Observability

- Use live data for the primary demo or provide a deterministic replay toggle for real recorded data. Label replay clearly.
- For the demo video under three minutes, show AWS execution proof in the UI alongside the outcome.
  Use a Step Functions execution ID and status, a DynamoDB state diff, or an S3 artifact URL.

## Verification & Hygiene

- After every UI change, verify the affected flow with Playwright MCP and fix console and network errors before calling it done.
- Update `CREDITS.md` whenever adding a major library or external API.

## Routine tasks

- Use `gpt-6-luna` at low reasoning effort for screenshot capture, scripted browser checks, running predefined tests, and other mechanical tasks when delegation is available. Batch related checks into one request and return paths, counts, and failures.
- Prefer direct automation when it avoids an extra model call. If Luna is unavailable, use an available low-usage model for routine work.
- Keep design decisions, visual review, diagnosis, and engineering judgment with the main agent.
