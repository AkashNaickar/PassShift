export const KILL_SWITCH_KEYS = ["ENABLE_BEDROCK", "ENABLE_POLLY", "ENABLE_HAZARD_WRITES"] as const;
export type KillSwitchKey = typeof KILL_SWITCH_KEYS[number];
export const KILL_SWITCH_LABELS: Record<KillSwitchKey, string> = {
  ENABLE_BEDROCK: "Bedrock phrasing",
  ENABLE_POLLY: "Polly speech",
  ENABLE_HAZARD_WRITES: "Hazard writes"
};

export interface FinOpsCostItem {
  service: string;
  assumption: string;
  monthlyUsd: number;
}

export interface IdleCostEstimate {
  currency: "USD";
  monthlyTotal: number;
  items: FinOpsCostItem[];
  note: string;
}

export interface SystemHealth {
  source: "AWS" | "LOCAL_FIXTURE";
  degraded: boolean;
  degradedReasons: string[];
  generatedAtUtc: string;
  killSwitches: Record<string, boolean>;
  cache: { audioRequests: number; cacheHits: number; cacheHitRatio: number | null };
  budget: { requestsUsed: number; requestsCap: number; tokensUsed: number; tokensCap: number; remainingPct: number };
  lastIngest: { executionArn: string; status: string; runTimeUtc: string; publishedAtUtc: string } | null;
  idleCostEstimate: IdleCostEstimate;
}

/**
 * Deterministic low-traffic planning estimate (not an AWS bill).
 * Assumptions are shown in the UI so judges can audit the arithmetic.
 */
export function estimateIdleCost(): IdleCostEstimate {
  const items: FinOpsCostItem[] = [
    { service: "Lambda (arm64, 256 MB)", assumption: "120 scheduled workflows + 100 demo sessions inside Lambda Free Tier", monthlyUsd: 0.00 },
    { service: "DynamoDB on-demand + TTL", assumption: "~50k reads and ~10k writes: $0.25/M read + $1.25/M write", monthlyUsd: 0.03 },
    { service: "S3 (versioned evidence + site)", assumption: "~2 GB snapshots, diffs, audio and static assets with lifecycle expiry", monthlyUsd: 0.04 },
    { service: "CloudFront + OAC", assumption: "SPA assets and cached audio under 10 GB edge transfer", monthlyUsd: 0.05 },
    { service: "Step Functions Standard", assumption: "120 workflows × ~5 state transitions inside the 4,000/month Free Tier", monthlyUsd: 0.00 },
    { service: "Amazon Polly (Kajal / Aditi)", assumption: "100 cached scripts × ~350 characters at $4 per 1M characters", monthlyUsd: 0.14 },
    { service: "Bedrock phrasing + guardrails", assumption: "Daily-capped phrasing with deterministic fallback; ~500 short calls", monthlyUsd: 0.08 }
  ];
  const monthlyTotal = Number(items.reduce((sum, item) => sum + item.monthlyUsd, 0).toFixed(2));
  return {
    currency: "USD", monthlyTotal, items,
    note: "Illustrative low-traffic planning estimate — not an AWS bill or spending limit."
  };
}

export function buildDegradedSystemHealth(nowMs = Date.now(), reason = "backend_unavailable"): SystemHealth {
  const switches: Record<string, boolean> = {};
  for (const key of KILL_SWITCH_KEYS) switches[key] = true;
  return {
    source: "AWS", degraded: true, degradedReasons: [reason],
    generatedAtUtc: new Date(nowMs).toISOString(),
    killSwitches: switches,
    cache: { audioRequests: 0, cacheHits: 0, cacheHitRatio: null },
    budget: { requestsUsed: 0, requestsCap: 2000, tokensUsed: 0, tokensCap: 50000, remainingPct: 100 },
    lastIngest: null,
    idleCostEstimate: estimateIdleCost()
  };
}

/** A paid operation needs both request and token capacity. */
export function remainingBudgetPct({requestsUsed, requestsCap, tokensUsed, tokensCap}: Omit<SystemHealth["budget"],"remainingPct">) {
  if (requestsCap <= 0 || tokensCap <= 0) return 0;
  const used = Math.max(requestsUsed / requestsCap, tokensUsed / tokensCap);
  return Math.max(0, Math.min(100, Math.round((1 - used) * 100)));
}
