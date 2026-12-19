import type { Mode } from "@passshift/shared";

export interface ReceiptInput {
  mode: Mode;
  head: { executionArn: string; isStale: boolean } | null;
  execution: { executionArn: string; status: string; output: { status: string } | null } | null;
  outcome: string;
  busy: string;
  error: string;
}

export interface ReceiptState {
  key: "PUBLISHED" | "RESTORED" | "STALE" | "FENCE" | "UNCONFIRMED" | "LOADING" | "UNAVAILABLE";
  label: string;
  confirmed: boolean;
  local: boolean;
}

// Fixture builds use placeholder ARNs that look real enough to display but never prove AWS execution.
export function isAwsExecutionArn(arn: string | undefined) {
  return !!arn && /^arn:aws:states:[a-z0-9-]+:\d{12}:execution:/.test(arn) && !/:LocalFixture:/.test(arn);
}

export function receiptState({ head, execution, busy, error }: ReceiptInput): ReceiptState {
  if (!head) return { key: busy ? "LOADING" : "UNAVAILABLE", label: busy ? "Loading" : "Unavailable", confirmed: false, local: false };
  const local = !isAwsExecutionArn(head.executionArn);
  const matched = !!execution && execution.executionArn === head.executionArn && execution.status === "SUCCEEDED";
  const output = execution?.output?.status;
  if (head.isStale) return { key: "STALE", label: "Stale", confirmed: false, local };
  if (error) return { key: "UNCONFIRMED", label: "Unconfirmed", confirmed: false, local };
  if (matched && output === "REJECTED_OUT_OF_ORDER") return { key: "FENCE", label: "Fence held", confirmed: false, local };
  if (matched && output === "BACKFILLED" && !local) return { key: "RESTORED", label: "Restored", confirmed: true, local };
  if (matched && output === "PUBLISHED" && !local) return { key: "PUBLISHED", label: "Published", confirmed: true, local };
  return { key: "UNCONFIRMED", label: "Unconfirmed", confirmed: false, local };
}
