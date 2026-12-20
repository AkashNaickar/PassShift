import { describe, expect, it } from "vitest";
import workflow from "../../statemachine/ingest.asl.json";

type ChoiceRule = {
  And?: ChoiceRule[];
  Or?: ChoiceRule[];
  Not?: ChoiceRule;
  Variable?: string;
  IsPresent?: boolean;
  StringEquals?: string;
  BooleanEquals?: boolean;
  NumericEquals?: number;
  NumericLessThan?: number;
  Next?: string;
};

type State = {
  Type: string;
  Next?: string;
  End?: boolean;
  Choices?: ChoiceRule[];
  Default?: string;
  Seconds?: number;
  Parameters?: Record<string, unknown>;
  OutputPath?: string;
  ResultPath?: string;
  TimeoutSeconds?: number;
  Resource?: string;
  Retry?: Array<{ ErrorEquals: string[]; IntervalSeconds: number; MaxAttempts: number; BackoffRate: number }>;
  Catch?: Array<{ ErrorEquals: string[]; ResultPath?: string; Next: string }>;
};

type Machine = { StartAt: string; TimeoutSeconds: number; States: Record<string, State> };

const machine = workflow as unknown as Machine;

function state(name: string): State {
  const found = machine.States[name];
  if (!found) throw new Error(`Unknown state ${name}`);
  return found;
}

function hasPath(input: unknown, path: string): boolean {
  if (path === "$") return true;
  if (!path.startsWith("$.")) throw new Error(`Unsupported path ${path}`);
  let current: unknown = input;
  for (const segment of path.slice(2).split(".")) {
    if (typeof current !== "object" || current === null ||
        !Object.prototype.hasOwnProperty.call(current, segment)) return false;
    current = (current as Record<string, unknown>)[segment];
  }
  return true;
}

function readPath(input: unknown, path: string): unknown {
  if (path === "$") return input;
  if (!hasPath(input, path)) throw new Error(`States.Runtime: missing ${path}`);
  let current: unknown = input;
  for (const segment of path.slice(2).split(".")) current = (current as Record<string, unknown>)[segment];
  return current;
}

function evalPath(path: string, input: unknown, context: unknown): unknown {
  if (path.startsWith("$$.")) return readPath(context, "$." + path.slice(3));
  return readPath(input, path);
}

function matches(rule: ChoiceRule, input: unknown): boolean {
  if (rule.And) return rule.And.every(child => matches(child, input));
  if (rule.Or) return rule.Or.some(child => matches(child, input));
  if (rule.Not) return !matches(rule.Not, input);
  if (!rule.Variable) throw new Error("Choice rule missing Variable");
  if (rule.IsPresent !== undefined) return hasPath(input, rule.Variable) === rule.IsPresent;
  const value = readPath(input, rule.Variable);
  if (rule.StringEquals !== undefined) return typeof value === "string" && value === rule.StringEquals;
  if (rule.BooleanEquals !== undefined) return typeof value === "boolean" && value === rule.BooleanEquals;
  if (rule.NumericEquals !== undefined) return typeof value === "number" && value === rule.NumericEquals;
  if (rule.NumericLessThan !== undefined) return typeof value === "number" && value < rule.NumericLessThan;
  throw new Error("Unsupported choice rule");
}

function choose(name: string, input: unknown): string {
  const choice = state(name);
  if (choice.Type !== "Choice") throw new Error(`${name} is not a Choice state`);
  for (const rule of choice.Choices ?? []) {
    if (!matches(rule, input)) continue;
    if (!rule.Next) throw new Error(`Choice rule in ${name} lacks Next`);
    return rule.Next;
  }
  if (!choice.Default) throw new Error("States.NoChoiceMatched");
  return choice.Default;
}

function pass(name: string, input: unknown, context?: unknown): unknown {
  const passState = state(name);
  if (passState.Type !== "Pass") throw new Error(`${name} is not a Pass state`);
  let result: unknown = input;
  if (passState.Parameters) {
    const mapped: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(passState.Parameters)) {
      if (key.endsWith(".$")) mapped[key.slice(0, -2)] = evalPath(String(value), input, context);
      else mapped[key] = value;
    }
    result = mapped;
  }
  if (passState.OutputPath) result = evalPath(passState.OutputPath, result, context);
  return result;
}

const executionArn = "arn:aws:states:ap-south-1:000000000000:execution:passshift:live-1";
const startedAt = "2026-12-20T00:00:00.000Z";
const scheduleRequest = { mode: "LIVE" };
const failure = { Error: "InvalidForecastError", Cause: "Open-Meteo 400" };
const staleOutput = (status: string, mode = "LIVE") => ({
  status, mode, reason: "NETWORK", extra: "preserved"
});

function staleInput(request: Record<string, unknown>, status: string, recoveryCount: number) {
  const stale = staleOutput(status, String(request.mode));
  return {
    request, executionArn, startedAt, recoveryCount, failure, stale,
  };
}

describe("bounded LIVE slow recovery", () => {
  it("raises the workflow timeout and preserves Prepare, quick retries and healthy paths", () => {
    expect(machine.TimeoutSeconds).toBe(7800);
    expect(machine.StartAt).toBe("Prepare");
    expect(pass("Prepare", scheduleRequest, { Execution: { Id: executionArn, StartTime: startedAt } }))
      .toEqual({ request: scheduleRequest, executionArn, startedAt, recoveryCount: 0 });

    const fetch = state("FetchForecast");
    expect(fetch).toMatchObject({
      Type: "Task", Resource: "${FetchForecastArn}", TimeoutSeconds: 50, Next: "ArchiveSnapshotToS3",
    });
    expect(fetch.Retry?.[0]).toMatchObject({ IntervalSeconds: 2, MaxAttempts: 2, BackoffRate: 2 });
    expect(fetch.Retry?.[0]?.ErrorEquals).toEqual(expect.arrayContaining([
      "UpstreamRateLimitError", "UpstreamTimeoutError", "UpstreamServerError",
      "UpstreamNetworkError", "States.Timeout", "Sandbox.Timedout",
    ]));
    expect(fetch.Catch?.[0]).toMatchObject({ ResultPath: "$.failure", Next: "MarkStaleLKG" });
    expect(fetch.Catch?.[0]?.ErrorEquals).toEqual(expect.arrayContaining(["InvalidForecastError"]));

    expect(state("ArchiveSnapshotToS3").Next).toBe("ComputeDiffAndPublish");
    expect(state("ComputeDiffAndPublish").End).toBe(true);

    const mark = state("MarkStaleLKG");
    expect(mark).toMatchObject({
      Type: "Task", Resource: "${MarkStaleLkgArn}", TimeoutSeconds: 35,
      ResultPath: "$.stale", Next: "ShouldRecover",
    });
    expect(mark.Retry?.[0]).toMatchObject({ IntervalSeconds: 2, MaxAttempts: 2, BackoffRate: 2 });
    expect(mark.End).toBeUndefined();
  });

  it.each([
    ["unchanged schedule input with absent fault and ordering flags", scheduleRequest, "STALE_LKG"],
    ["explicit NONE fault and false ordering flag", {
      mode: "LIVE", injectFault: "NONE", simulateOutOfOrder: false,
    }, "UNAVAILABLE"],
  ] as Array<[string, Record<string, unknown>, string]>)(
    "recovers real LIVE failures for %s and %s status", (_label, request, status) => {
      const input = staleInput(request, status, 0);
      expect(choose("ShouldRecover", input)).toBe("RecoveryDelay");
      expect(choose("RecoveryDelay", input)).toBe("Wait15Minutes");
    });

  it("routes an HTTP 400 InvalidForecastError reported as STALE_LKG after MarkStaleLKG", () => {
    const input = staleInput(scheduleRequest, "STALE_LKG", 0);
    expect(input.failure).toEqual({ Error: "InvalidForecastError", Cause: "Open-Meteo 400" });
    expect(choose("ShouldRecover", input)).toBe("RecoveryDelay");
  });

  it.each([
    [0, "Wait15Minutes", 900, "ResumeFetchAfter15", 1],
    [1, "Wait30Minutes", 1800, "ResumeFetchAfter30", 2],
    [2, "Wait60Minutes", 3600, "ResumeFetchAfter60", 3],
  ] as Array<[number, string, number, string, number]>)(
    "waits then resumes FetchForecast from recovery count %s", (count, waitName, seconds, resumeName, nextCount) => {
      const input = staleInput(scheduleRequest, "STALE_LKG", count);
      expect(choose("ShouldRecover", input)).toBe("RecoveryDelay");
      expect(choose("RecoveryDelay", input)).toBe(waitName);
      expect(state(waitName)).toMatchObject({ Type: "Wait", Seconds: seconds, Next: resumeName });
      expect(state(resumeName)).toMatchObject({ Type: "Pass", Next: "FetchForecast" });

      const resumed = pass(resumeName, input);
      expect(resumed).toEqual({
        request: scheduleRequest, executionArn, startedAt, recoveryCount: nextCount,
      });
      expect(resumed).not.toHaveProperty("failure");
      expect(resumed).not.toHaveProperty("stale");
    });

  it.each([
    ["REPLAY mode", { mode: "REPLAY", replayId: "877a7d79-77cc-492f-9de9-ae51968eab76" }, "STALE_LKG", 0],
    ["WHIPSAW mode", { mode: "WHIPSAW" }, "STALE_LKG", 0],
    ["injected 429", { mode: "LIVE", injectFault: "429" }, "STALE_LKG", 0],
    ["injected timeout", { mode: "LIVE", injectFault: "TIMEOUT" }, "UNAVAILABLE", 0],
    ["simulated out of order", { mode: "LIVE", simulateOutOfOrder: true }, "STALE_LKG", 0],
    ["quarantined schema drift", scheduleRequest, "LKG_PRESERVED", 0],
    ["superseded stale update", scheduleRequest, "SUPERSEDED", 0],
    ["unknown stale status", scheduleRequest, "NO_CHANGE", 0],
    ["exhausted three retries", scheduleRequest, "STALE_LKG", 3],
  ] as Array<[string, Record<string, unknown>, string, number]>)(
    "finishes through Pass with preserved stale output for %s", (_label, request, status, count) => {
      const input = staleInput(request, status, count);
      expect(choose("ShouldRecover", input)).toBe("FinishStale");
      expect(state("FinishStale")).toMatchObject({ Type: "Pass", OutputPath: "$.stale", End: true });
      expect(pass("FinishStale", input)).toBe(input.stale);
    });

  it("never schedules another wait once the retry bound is reached", () => {
    expect(choose("RecoveryDelay", { recoveryCount: 3 })).toBe("FinishStale");
  });
});
