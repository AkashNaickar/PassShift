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

## Codex workflow

- Use Standard speed with Persistent off. Choose the lightest model that can verify the result. Use Low or Light effort for narrow changes, Medium for normal multi-file work, and High for a specific blocker or risky cross-service change.
- Keep orchestration in the main chat. Give each fresh worker chat one scoped outcome and its verification criteria. Workers complete their tasks directly without delegating. Batch related mechanical checks and use direct automation where possible.
- Start with the relevant files and one reproduction when applicable. Make the smallest sound patch, verify the changed behavior, and stop. Report failing test names, relevant error lines, and anything that was not verified.
