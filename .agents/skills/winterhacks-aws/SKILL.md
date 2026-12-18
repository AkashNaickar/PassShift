---
name: winterhacks-aws
description: Apply Winter Hacks cost, deployment, and demo checks to any AWS architecture, IaC, Lambda, DynamoDB, Step Functions, Strands Agents, or deployment task.
---

# Deliver one AWS vertical slice

1. Use SAM and the `aws-serverless` MCP with profile `hackathon` in `us-east-1`. Before writing Strands Agents SDK code or using an unfamiliar AWS API, query `aws-knowledge` MCP and verify the relevant method, request shape, and permissions.
2. Apply the service allowlist and prohibitions in `AGENTS.md`. Check Free Tier eligibility and expected request, storage, and execution volume. Flag any likely charges before provisioning.
3. Define resources in IaC. Scope IAM actions to the required resources. Use idempotency keys or conditional writes for retries and concurrent updates. Log correlation IDs as JSON without secrets.
4. Return a real execution ID and status, state diff, or artifact URL to the UI. Show it beside the result and identify replayed runs clearly.
5. Before deploying, confirm the target account, profile, and region. Run `sam validate --lint --profile hackathon --region us-east-1`. For CDK, run `cdk synth` and validate the synthesized templates with `cfn-lint`. Fix validation failures before deploying.
6. After deployment, exercise the real AWS flow and match the UI proof to the backend result. Record the verification before starting another feature.
