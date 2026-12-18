---
name: plan-before-code
description: Plan and obtain user approval before starting a new feature, major refactor, or multi-file change.
---

# Agree on scope before editing

Inspect the relevant files without modifying them. Present a short plan first.

- State the single outcome and what stays out of scope.
- List each file to create, edit, or remove and the change it needs.
- Define the data contract with inputs, outputs, state transitions, and error cases. If unchanged, identify the contract to preserve.
- Give a verification step with an observable pass condition. For a feature, include real AWS end-to-end verification.

Ask the user to approve the plan. Stop and wait for explicit approval before writing code or changing files.
Implement only the approved scope. If it expands, present the delta and wait for approval again.
