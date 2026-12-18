import type { Mode, Trigger } from "@passshift/shared";

export interface Workflow {
  request: Trigger;
  executionArn: string;
  startedAt: string;
  retryCount?: number;
}

export interface Run extends Workflow {
  runTimeUtc: string;
}

export interface Archived extends Run {
  s3RawKey: string;
  backfill?: string[];
}

export function env(name: string) {
  const value = process.env[name];
  if (!value) throw new Error("Missing environment setting " + name);
  return value;
}

export function log(event: string, trace: {
  correlationId: string;
  mode: Mode | null;
  runTimeUtc: string | null;
  invariantResult: string;
  durationMs: number;
}, details: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ event, ...trace, ...details }));
}

/** Emit one CloudWatch Embedded Metric Format event without changing ordinary logs. */
export function emitMetric(
  name: string,
  value: number,
  unit: "Count" | "Milliseconds" | "None",
  dimensions: Record<string, string> = {},
  fields: Record<string, unknown> = {}
) {
  if (!/^[A-Za-z][A-Za-z0-9_]{0,254}$/.test(name) || !Number.isFinite(value)) return;
  const entries = Object.entries(dimensions).filter(([key, item]) =>
    /^[A-Za-z][A-Za-z0-9_]{0,254}$/.test(key) && typeof item === "string" && item.length > 0 && item.length <= 256
  ).slice(0, 9);
  const dimensionNames = entries.map(([key]) => key);
  const record: Record<string, unknown> = {
    ...fields, ...Object.fromEntries(entries), [name]: value,
    _aws: { Timestamp: Date.now(), CloudWatchMetrics: [{ Namespace: "PassShift", Dimensions: [dimensionNames], Metrics: [{ Name: name, Unit: unit }] }] }
  };
  console.log(JSON.stringify(record));
}

export function emitDuration(ms: number, operation: string) {
  emitMetric("LambdaDuration", ms, "Milliseconds", {operation});
}

export function traced<T extends Workflow, R extends { status: string; runTimeUtc?: string }>(
  event: string, fn: (input: T) => Promise<R>
) {
  return async (input: T) => {
    const start = Date.now();
    const trace = {
      correlationId: input.executionArn, mode: input.request.mode,
      runTimeUtc: "runTimeUtc" in input && typeof input.runTimeUtc === "string" ? input.runTimeUtc : null
    };
    try {
      const result = await fn(input);
      emitDuration(Date.now() - start, event);
      log(event, { ...trace, runTimeUtc: result.runTimeUtc ?? trace.runTimeUtc,
        durationMs: Date.now() - start, invariantResult: result.status });
      return result;
    } catch (err) {
      emitDuration(Date.now() - start, event);
      log(event, { ...trace, invariantResult: err instanceof Error ? err.name : "ERROR",
        durationMs: Date.now() - start });
      throw err;
    }
  };
}
