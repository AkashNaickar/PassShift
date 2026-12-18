import type { Mode, Trigger } from "@passshift/shared";

export interface Workflow {
  request: Trigger;
  executionArn: string;
  startedAt: string;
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
      log(event, { ...trace, runTimeUtc: result.runTimeUtc ?? trace.runTimeUtc,
        durationMs: Date.now() - start, invariantResult: result.status });
      return result;
    } catch (err) {
      log(event, { ...trace, invariantResult: err instanceof Error ? err.name : "ERROR",
        durationMs: Date.now() - start });
      throw err;
    }
  };
}
