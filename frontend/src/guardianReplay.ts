import * as roadAdvisory from "./roadAdvisory";
import {
  execute, read, watchWindow, wait,
  type Execution, type Head, type Input, type WatchInput
} from "./api";

export interface GuardianProof {
  executionArn: string;
  replayId: string;
  before: string;
  after: string;
  alternativeSlot: number | null;
  message: string;
  beforeSnow: number;
  afterSnow: number;
  orderVerified: boolean;
  runTimeUtc: string;
  digest: string;
  artifactKey: string;
}

const REPLAY_DATE = "2026-12-10";
const WINDOW_ID = "0530-0830";
const TRIGGER_GAP_MS = 2100;
const WATCH_GAP_MS = 10_500;
const MAX_WATCH_POLLS = 3;
const PINNED_ORDER_SHA256 = "d5b968fea2abee95d45aef80ac80e0090581ad9ee925fb0adcf49a8f3a45b9d4";
const PINNED_ORDER_URL =
  "https://cdn.s3waas.gov.in/s37647966b7343c29048673252e490f736/uploads/2026/12/17968090984914.pdf";

interface GuardianReceipt {
  executionArn: string;
  runTimeUtc: string;
  date: string;
  slot: number;
  vehicle: "2WD" | "4X4";
  before: string;
  after: string;
  reason: string;
  alternativeSlot: number | null;
  message: string;
}

interface StepResult {
  executionArn: string;
  runTimeUtc: string | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function abortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error) return reason;
  const error = new Error("Guardian replay was aborted.");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError(signal);
}

function guard<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  throwIfAborted(signal);
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      action();
    };
    const onAbort = () => finish(() => reject(abortError(signal)));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      value => finish(() => resolve(value)),
      error => finish(() => reject(error))
    );
  });
}

async function call<T>(request: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  throwIfAborted(signal);
  return guard(request(), signal);
}

async function pause(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  await guard(Promise.resolve(wait(ms)), signal);
}

function isRateLimited(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const status = (error as Error & { status?: unknown }).status;
  if (status === 429 || error.name === "RateLimitError" || error.name === "TooManyRequestsException") return true;
  return /\b429\b|too many requests|rate limit|demo is busy/i.test(error.message);
}

function validateWatchResponse(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("Invalid Trip Guardian watch response.");
  if (typeof value.status === "string" && value.status !== "TEST_SINK") {
    throw new Error("Trip Guardian watch did not use the isolated test sink.");
  }
  if (value.channel !== undefined && value.channel !== "test") {
    throw new Error("Trip Guardian replay must never request an email watch.");
  }
  if (value.emailSent === true) {
    throw new Error("Trip Guardian unexpectedly reported an email during replay.");
  }
  return value;
}

function parseReceipt(value: unknown): GuardianReceipt {
  if (!isRecord(value)) throw new Error("Invalid Trip Guardian receipt.");
  const {
    executionArn, runTimeUtc, date, slot, vehicle, before, after, reason, alternativeSlot, message
  } = value;
  if (typeof executionArn !== "string" || executionArn.length === 0) {
    throw new Error("Invalid Trip Guardian receipt: missing execution ARN.");
  }
  if (typeof runTimeUtc !== "string" || runTimeUtc.length === 0) {
    throw new Error("Invalid Trip Guardian receipt: missing run time.");
  }
  if (typeof date !== "string" || date.length === 0) {
    throw new Error("Invalid Trip Guardian receipt: missing date.");
  }
  if (typeof slot !== "number" || !Number.isInteger(slot)) {
    throw new Error("Invalid Trip Guardian receipt: invalid slot.");
  }
  if (vehicle !== "2WD" && vehicle !== "4X4") {
    throw new Error("Invalid Trip Guardian receipt: invalid vehicle.");
  }
  if (typeof before !== "string" || before.length === 0 || typeof after !== "string" || after.length === 0) {
    throw new Error("Invalid Trip Guardian receipt: missing signal change.");
  }
  if (typeof reason !== "string" || reason.length === 0) {
    throw new Error("Invalid Trip Guardian receipt: missing reason.");
  }
  if (alternativeSlot !== null && (typeof alternativeSlot !== "number" || !Number.isInteger(alternativeSlot))) {
    throw new Error("Invalid Trip Guardian receipt: invalid alternative slot.");
  }
  if (typeof message !== "string" || message.trim().length === 0) {
    throw new Error("Invalid Trip Guardian receipt: missing message.");
  }
  return {
    executionArn, runTimeUtc, date, slot, vehicle, before, after, reason,
    alternativeSlot, message
  };
}

function requireHead(value: Head | null, label: string): Head {
  if (!isRecord(value)) throw new Error("The " + label + " published REPLAY head is unavailable.");
  return value as unknown as Head;
}

function requireSlotZero(head: Head, label: string) {
  const window = head.windows?.[0];
  if (!window) throw new Error("The " + label + " published head is missing the 05:30-08:30 window.");
  if (head.windowDate !== undefined && head.windowDate !== REPLAY_DATE) {
    throw new Error("The " + label + " published head is for an unexpected date.");
  }
  const id = window.windowId ?? (window as unknown as { id?: string }).id;
  if (id !== undefined && id !== WINDOW_ID) {
    throw new Error("The " + label + " published head is missing the watched window.");
  }
  if (window.slot !== undefined && window.slot !== 0) {
    throw new Error("The " + label + " published head is not for slot 0.");
  }
  return window;
}

function expectedAlternativeSlot(head: Head): number | null {
  for (let index = 1; index < head.windows.length; index++) {
    const window = head.windows[index];
    if (window?.signal === "GO") return typeof window.slot === "number" ? window.slot : index;
  }
  return null;
}

export async function runGuardianReplay(
  progress: (label: string) => void,
  signal?: AbortSignal
): Promise<GuardianProof> {
  throwIfAborted(signal);
  const notify = (label: string) => {
    if (!signal?.aborted) progress(label);
  };

  const replayId = globalThis.crypto.randomUUID();
  const watchInput: WatchInput = {
    mode: "REPLAY",
    replayId,
    date: REPLAY_DATE,
    window: WINDOW_ID,
    vehicle: "2WD",
    direction: "MANALI_TO_SISSU",
    leg: "outbound",
    channel: "test",
    preDeparture: true
  };

  let lastWatchAt: number | undefined;
  const requestWatch = async (): Promise<Record<string, unknown>> => {
    if (lastWatchAt !== undefined) {
      const remaining = WATCH_GAP_MS - (Date.now() - lastWatchAt);
      if (remaining > 0) await pause(Math.ceil(remaining / 100) * 100, signal);
    }
    try {
      const response = await call(() => watchWindow(watchInput), signal);
      return validateWatchResponse(response);
    } finally {
      lastWatchAt = Date.now();
    }
  };

  const runStep = async (step: 1 | 2): Promise<StepResult> => {
    throwIfAborted(signal);
    let lastState: Execution | undefined;
    let lastStatus = "";
    const input: Input = { mode: "REPLAY", replayId, runStep: step };
    notify("Running replay step " + step + " of 2");
    const output = await call(() => execute(input, state => {
      throwIfAborted(signal);
      lastState = state;
      if (state.status && state.status !== lastStatus) {
        lastStatus = state.status;
        notify("Replay step " + step + " · " + state.status);
      }
    }), signal);
    throwIfAborted(signal);
    const result = output as unknown;
    if (!isRecord(result) || result.status !== "PUBLISHED") {
      const status = isRecord(result) && typeof result.status === "string" ? result.status : "unknown";
      throw new Error("Replay step " + step + " did not publish a forecast (" + status + ").");
    }
    const stateArn = typeof lastState?.executionArn === "string" ? lastState.executionArn : undefined;
    const outputArn = typeof result.executionArn === "string" ? result.executionArn : undefined;
    const executionArn = stateArn || outputArn;
    if (!executionArn) {
      throw new Error("Replay step " + step + " did not return an execution ARN.");
    }
    const runTimeUtc = typeof result.runTimeUtc === "string" ? result.runTimeUtc : undefined;
    return { executionArn, runTimeUtc };
  };

  notify("Setting up Bhalu’s test watch…");
  await requestWatch();

  await runStep(1);
  notify("Checking the first forecast…");
  const beforeHead = requireHead(await call(() => read("REPLAY", replayId), signal), "step 1");
  const beforeWindow = requireSlotZero(beforeHead, "step 1");

  notify("Waiting for the next forecast…");
  await pause(TRIGGER_GAP_MS, signal);

  const secondStep = await runStep(2);
  notify("Comparing the updated forecast…");
  const afterHead = requireHead(await call(() => read("REPLAY", replayId), signal), "step 2");
  const afterWindow = requireSlotZero(afterHead, "step 2");

  if (afterHead.executionArn !== secondStep.executionArn) {
    throw new Error("Published REPLAY head does not match the second replay step execution ARN.");
  }
  if (secondStep.runTimeUtc !== undefined && secondStep.runTimeUtc !== afterHead.runTimeUtc) {
    throw new Error("Published REPLAY head does not match the second replay step run time.");
  }

  const beforeSignal = beforeWindow.signal;
  const afterSignal = afterWindow.signal;
  if (beforeSignal !== "CAUTION" || afterSignal !== "HOLD") {
    throw new Error("Published replay heads do not show the expected CAUTION to HOLD change.");
  }
  const beforeSnow = beforeWindow.metrics?.maxPortalSnowfallCm;
  const afterSnow = afterWindow.metrics?.maxPortalSnowfallCm;
  if (typeof beforeSnow !== "number" || !Number.isFinite(beforeSnow) ||
      typeof afterSnow !== "number" || !Number.isFinite(afterSnow)) {
    throw new Error("Published replay heads are missing portal snowfall metrics.");
  }
  const digest = afterWindow.decisionDigest;
  if (typeof digest !== "string" || digest.length === 0) {
    throw new Error("Published replay decision digest is unavailable.");
  }
  const artifactKey = afterHead.s3DiffKey;
  if (typeof artifactKey !== "string" || artifactKey.length === 0) {
    throw new Error("Published replay artifact key is unavailable.");
  }
  const alternativeSlot = expectedAlternativeSlot(afterHead);

  notify("Checking whether Bhalu caught the change…");
  let receipt: GuardianReceipt | undefined;
  let lastRateLimit: Error | undefined;
  for (let attempt = 0; attempt < MAX_WATCH_POLLS && !receipt; attempt++) {
    let response: Record<string, unknown>;
    try {
      response = await requestWatch();
    } catch (error) {
      if (signal?.aborted) throw abortError(signal);
      if (isRateLimited(error)) {
        lastRateLimit = error instanceof Error ? error : new Error("Trip Guardian watch was rate limited.");
        continue;
      }
      throw error;
    }
    const rawReceipt = response.receipt;
    if (rawReceipt === undefined || rawReceipt === null) continue;
    receipt = parseReceipt(rawReceipt);
  }
  if (!receipt) {
    if (lastRateLimit) throw lastRateLimit;
    throw new Error("Trip Guardian did not capture a test-sink receipt after replay step 2.");
  }

  if (receipt.date !== REPLAY_DATE) {
    throw new Error("Trip Guardian receipt is for an unexpected date.");
  }
  if (receipt.slot !== 0) {
    throw new Error("Trip Guardian receipt is not for slot 0.");
  }
  if (receipt.vehicle !== "2WD") {
    throw new Error("Trip Guardian receipt is not for a 2WD vehicle.");
  }
  if (receipt.executionArn !== secondStep.executionArn) {
    throw new Error("Trip Guardian receipt execution ARN does not match the second replay step.");
  }
  if (receipt.runTimeUtc !== afterHead.runTimeUtc) {
    throw new Error("Trip Guardian receipt run time does not match the published REPLAY head.");
  }
  if (receipt.before !== beforeSignal || receipt.after !== afterSignal) {
    throw new Error("Trip Guardian receipt signal change does not match the published REPLAY heads.");
  }
  if (receipt.reason !== "SIGNAL_DOWNGRADE") {
    throw new Error("Trip Guardian receipt reason does not match the CAUTION to HOLD downgrade.");
  }
  if (receipt.alternativeSlot !== alternativeSlot) {
    throw new Error("Trip Guardian alternative slot does not match the next published GO window.");
  }

  notify("Checking the district order…");
  let orderVerified = false;
  try {
    const advisory = await call(() => signal
      ? roadAdvisory.readAdvisory("REPLAY", signal)
      : roadAdvisory.readAdvisory("REPLAY"), signal);
    if (!signal?.aborted) {
      const order = advisory?.order;
      orderVerified = !!order && order.verified === true &&
        order.url === PINNED_ORDER_URL &&
        typeof order.sha256 === "string" &&
        order.sha256.toLowerCase() === PINNED_ORDER_SHA256.toLowerCase();
    }
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) {
      throw signal?.aborted ? abortError(signal) : error;
    }
    orderVerified = false;
  }
  throwIfAborted(signal);

  return {
    executionArn: secondStep.executionArn,
    replayId,
    before: receipt.before,
    after: receipt.after,
    alternativeSlot: receipt.alternativeSlot,
    message: receipt.message,
    beforeSnow,
    afterSnow,
    orderVerified,
    runTimeUtc: afterHead.runTimeUtc,
    digest,
    artifactKey
  };
}
