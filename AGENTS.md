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

- Use Standard speed with Persistent off.
- The main Codex chat (preferred `gpt-6.3-astra`) owns planning, decisions, architecture, task boundaries, review, independent verification, and final communication.
- Delegate investigation, implementation, docs, testing, and fixes to fresh DeepSeek V4.1 Flash Max workers via OpenCode.
- Read-only PowerShell: `opencode run --agent plan --model "opencode-go/deepseek-v4.1-flash#max" "<task>"`
- Edits PowerShell: `opencode run --agent build --model "opencode-go/deepseek-v4.1-flash#max" "<task>"`
- Give each worker one scoped outcome, owned paths, constraints, and pass criteria. Workers never delegate and must preserve existing work. They report changed paths, checks, named failures, relevant error lines, and unverified items.
- Batch related mechanical checks and use direct automation where possible. Start with the relevant files and one reproduction when applicable. Make the smallest sound patch, verify the changed behavior, and stop.
- Main chat reviews diffs and verifies pass criteria before accepting results. Report routing failures and do not silently switch models.
