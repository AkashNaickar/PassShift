---
name: sharp-demo-ui
description: Build or refine frontend UI components and layouts for a clear 1080p Winter Hacks demo and verify them with Playwright MCP.
---

# Make the outcome obvious

- Design the first view so a viewer can identify the action and its result within 15 seconds of a 1920 × 1080 recording.
- Give one primary signal or outcome the strongest visual emphasis. Keep a live activity trace nearby with a readable AWS execution ID, state change, or artifact link.
- Label deterministic replay clearly. Keep loading, success, empty, and failure states understandable.
- Avoid generic purple gradients, bloated KPI cards, and cluttered dashboards. Remove decoration that competes with the result.

After every UI change, use Playwright MCP to run the affected flow at 1920 × 1080 and check a narrow viewport.
Inspect screenshots for clipping, overlap, unreadable labels, and unintended scrolling. Check console messages and network requests.
Fix layout defects, console errors, and failed requests, then rerun the flow. Report any unverified state if blocked.
