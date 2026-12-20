import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Execution, Head, Input, WatchInput } from "./api";

const api = vi.hoisted(() => ({
  execute: vi.fn(),
  read: vi.fn(),
  watchWindow: vi.fn(),
  wait: vi.fn()
}));
const advisory = vi.hoisted(() => ({ readAdvisory: vi.fn() }));

vi.mock("./api", () => api);
vi.mock("./roadAdvisory", () => advisory);

import { runGuardianReplay } from "./guardianReplay";

const REPLAY_DATE = "2026-12-10";
const ARN_ONE = "arn:aws:states:ap-south-1:000000000000:execution:passshift:step-one";
const ARN_TWO = "arn:aws:states:ap-south-1:000000000000:execution:passshift:step-two";
const RUN_ONE = "2026-12-06T12:00:00Z";
const RUN_TWO = "2026-12-06T18:00:00Z";
const DIGEST = "a".repeat(64);
const ARTIFACT_KEY = "diffs/replay-sessions/replay/REPLAY/" + RUN_TWO + ".json";
const DDMA_URL =
  "https://cdn.s3waas.gov.in/s37647966b7343c29048673252e490f736/uploads/2026/12/17968090984914.pdf";
const DDMA_SHA = "d5b968fea2abee95d45aef80ac80e0090581ad9ee925fb0adcf49a8f3a45b9d4";
const SLOT_IDS = ["0530-0830", "0830-1130", "1130-1430", "1430-1730"] as const;

function makeHead(options: {
  signals: Array<"CAUTION" | "GO" | "HOLD">;
  snow: number;
  digest: string;
  arn: string;
  runTimeUtc: string;
  s3DiffKey: string;
}): Head {
  const windows = SLOT_IDS.map((id, slot) => ({
    windowId: id,
    slot,
    signal: options.signals[slot],
    mode: "REPLAY",
    windowDate: REPLAY_DATE,
    runTimeUtc: options.runTimeUtc,
    metrics: {
      maxPortalSnowfallCm: slot === 0 ? options.snow : 0,
      maxSnowfallDeltaCm: 0,
      minPortalTempC: 0,
      tempDeltaC: 0
    },
    decisionDigest: slot === 0 ? options.digest : "slot-" + slot + "-digest"
  }));
  return {
    mode: "REPLAY",
    windowDate: REPLAY_DATE,
    runTimeUtc: options.runTimeUtc,
    executionArn: options.arn,
    s3DiffKey: options.s3DiffKey,
    windows
  } as unknown as Head;
}

const beforeHead = makeHead({
  signals: ["CAUTION", "GO", "GO", "GO"],
  snow: 1.05,
  digest: "b".repeat(64),
  arn: ARN_ONE,
  runTimeUtc: RUN_ONE,
  s3DiffKey: "diffs/replay-sessions/replay/REPLAY/" + RUN_ONE + ".json"
});
const afterHead = makeHead({
  signals: ["HOLD", "CAUTION", "GO", "GO"],
  snow: 4.27,
  digest: DIGEST,
  arn: ARN_TWO,
  runTimeUtc: RUN_TWO,
  s3DiffKey: ARTIFACT_KEY
});

const receipt = {
  executionArn: ARN_TWO,
  runTimeUtc: RUN_TWO,
  date: REPLAY_DATE,
  slot: 0,
  vehicle: "2WD",
  before: "CAUTION",
  after: "HOLD",
  reason: "SIGNAL_DOWNGRADE",
  alternativeSlot: 2,
  message:
    "PassShift Trip Guardian • Manali to Sissu • 2WD • outbound. " +
    "2026-12-10, 05:30–08:30 IST. Weather changed from CAUTION to HOLD. " +
    "Later GO forecast: 11:30–14:30 IST. Verify road access with police before leaving."
} as const;

const validAdvisory = {
  access: "UNVERIFIED",
  source: "DDMA Lahaul & Spiti",
  checkedAt: "2026-12-20T09:30:00.000Z",
  latest: null,
  order: {
    date: REPLAY_DATE,
    url: DDMA_URL,
    sha256: DDMA_SHA,
    issued: "2026-12-09",
    verified: true
  }
};

let now = 0;

function primeHappyWatch() {
  let poll = 0;
  api.watchWindow.mockImplementation(async () => {
    poll++;
    if (poll === 1) return { status: "TEST_SINK", mode: "REPLAY", date: REPLAY_DATE, window: SLOT_IDS[0] };
    if (poll === 2) return { status: "TEST_SINK", receipt };
    return { status: "TEST_SINK" };
  });
}

function primeHappyExecute() {
  api.execute.mockImplementation(async (input: Input, onProgress: (state: Execution) => void) => {
    const arn = input.runStep === 1 ? ARN_ONE : ARN_TWO;
    const runTimeUtc = input.runStep === 1 ? RUN_ONE : RUN_TWO;
    onProgress({ executionArn: arn, status: "RUNNING", steps: [], output: null });
    onProgress({
      executionArn: arn,
      status: "SUCCEEDED",
      steps: ["FetchForecast", "Publish"],
      output: { status: "PUBLISHED" }
    });
    return { status: "PUBLISHED", runTimeUtc };
  });
}

function primeHappy() {
  primeHappyExecute();
  primeHappyWatch();
  api.read.mockResolvedValueOnce(beforeHead).mockResolvedValueOnce(afterHead);
  advisory.readAdvisory.mockResolvedValue(validAdvisory);
}

beforeEach(() => {
  now = 0;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  api.execute.mockReset();
  api.read.mockReset();
  api.watchWindow.mockReset();
  api.wait.mockReset();
  api.wait.mockImplementation(async (ms: number) => {
    now += ms;
  });
  advisory.readAdvisory.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runGuardianReplay", () => {
  it("runs isolated replay steps 1 then 2 and returns a verified guardian proof", async () => {
    primeHappy();
    const progress = vi.fn();
    const proof = await runGuardianReplay(progress);

    expect(proof).toMatchObject({
      executionArn: ARN_TWO,
      before: "CAUTION",
      after: "HOLD",
      alternativeSlot: 2,
      message: receipt.message,
      beforeSnow: 1.05,
      afterSnow: 4.27,
      orderVerified: true,
      runTimeUtc: RUN_TWO,
      digest: DIGEST,
      artifactKey: ARTIFACT_KEY
    });
    expect(proof.replayId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

    expect(api.execute).toHaveBeenCalledTimes(2);
    expect(api.execute.mock.calls[0]?.[0]).toEqual({ mode: "REPLAY", replayId: proof.replayId, runStep: 1 });
    expect(api.execute.mock.calls[1]?.[0]).toEqual({ mode: "REPLAY", replayId: proof.replayId, runStep: 2 });
    expect(api.read.mock.calls).toEqual([["REPLAY", proof.replayId], ["REPLAY", proof.replayId]]);

    expect(api.watchWindow).toHaveBeenCalledTimes(2);
    const watchInput = api.watchWindow.mock.calls[0]?.[0] as WatchInput;
    expect(watchInput).toEqual({
      mode: "REPLAY",
      replayId: proof.replayId,
      date: REPLAY_DATE,
      window: "0530-0830",
      vehicle: "2WD",
      direction: "MANALI_TO_SISSU",
      leg: "outbound",
      channel: "test",
      preDeparture: true
    });
    expect(watchInput.channel).not.toBe("email");
    expect(JSON.stringify(api.watchWindow.mock.calls)).not.toContain('"LIVE"');

    expect(api.wait.mock.calls.map(call => call[0])).toEqual([2100, 8400]);
    expect(advisory.readAdvisory).toHaveBeenCalledWith("REPLAY");
    expect(progress).toHaveBeenCalled();
  });

  it("polls the test-sink watch at most three times and never runs a third replay step", async () => {
    primeHappyExecute();
    api.watchWindow.mockResolvedValue({ status: "TEST_SINK" });
    api.read.mockResolvedValueOnce(beforeHead).mockResolvedValueOnce(afterHead);
    advisory.readAdvisory.mockResolvedValue(validAdvisory);

    await expect(runGuardianReplay(vi.fn())).rejects.toThrow("did not capture a test-sink receipt");
    expect(api.execute).toHaveBeenCalledTimes(2);
    expect(api.execute.mock.calls.map(call => (call[0] as Input).runStep)).toEqual([1, 2]);
    expect(api.watchWindow).toHaveBeenCalledTimes(4);
    expect(api.wait.mock.calls.map(call => call[0])).toEqual([2100, 8400, 10500, 10500]);
    expect(advisory.readAdvisory).not.toHaveBeenCalled();
  });

  it("retries a rate-limited watch poll within the three-attempt budget", async () => {
    primeHappyExecute();
    let poll = 0;
    api.watchWindow.mockImplementation(async () => {
      poll++;
      if (poll === 1) return { status: "TEST_SINK" };
      if (poll === 2) throw new Error("The demo is busy. Try again in a moment.");
      return { status: "TEST_SINK", receipt };
    });
    api.read.mockResolvedValueOnce(beforeHead).mockResolvedValueOnce(afterHead);
    advisory.readAdvisory.mockResolvedValue(validAdvisory);

    const proof = await runGuardianReplay(vi.fn());
    expect(proof.executionArn).toBe(ARN_TWO);
    expect(api.watchWindow).toHaveBeenCalledTimes(3);
    expect(api.wait.mock.calls.map(call => call[0])).toEqual([2100, 8400, 10500]);
  });

  it("rejects mismatched receipt evidence instead of reporting a proof", async () => {
    primeHappyExecute();
    api.watchWindow.mockImplementation(async () => ({
      status: "TEST_SINK",
      receipt: { ...receipt, alternativeSlot: 3 }
    }));
    api.read.mockResolvedValueOnce(beforeHead).mockResolvedValueOnce(afterHead);
    advisory.readAdvisory.mockResolvedValue(validAdvisory);

    await expect(runGuardianReplay(vi.fn())).rejects.toThrow("alternative slot");
  });

  it("rejects a receipt with an invalid shape", async () => {
    primeHappyExecute();
    api.watchWindow.mockImplementation(async () => ({
      status: "TEST_SINK",
      receipt: { ...receipt, message: "" }
    }));
    api.read.mockResolvedValueOnce(beforeHead).mockResolvedValueOnce(afterHead);
    advisory.readAdvisory.mockResolvedValue(validAdvisory);

    await expect(runGuardianReplay(vi.fn())).rejects.toThrow("Invalid Trip Guardian receipt");
  });

  it("rejects a receipt ARN that does not match the second replay step", async () => {
    primeHappyExecute();
    api.watchWindow.mockImplementation(async () => ({
      status: "TEST_SINK",
      receipt: { ...receipt, executionArn: ARN_ONE }
    }));
    api.read.mockResolvedValueOnce(beforeHead).mockResolvedValueOnce(afterHead);
    advisory.readAdvisory.mockResolvedValue(validAdvisory);

    await expect(runGuardianReplay(vi.fn())).rejects.toThrow("execution ARN");
  });

  it("sets orderVerified false when the DDMA advisory is unavailable or does not match the pinned hash", async () => {
    primeHappy();
    advisory.readAdvisory.mockRejectedValueOnce(new Error("Advisory request failed (HTTP 503)"));
    const unavailable = await runGuardianReplay(vi.fn());
    expect(unavailable.orderVerified).toBe(false);

    primeHappy();
    advisory.readAdvisory.mockResolvedValueOnce({
      ...validAdvisory,
      order: { ...validAdvisory.order, sha256: "0".repeat(64) }
    });
    const mismatch = await runGuardianReplay(vi.fn());
    expect(mismatch.orderVerified).toBe(false);
  });

  it("aborts on unmount before starting or during waits", async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(runGuardianReplay(vi.fn(), preAborted.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(api.watchWindow).not.toHaveBeenCalled();
    expect(api.execute).not.toHaveBeenCalled();
    expect(api.read).not.toHaveBeenCalled();
    expect(advisory.readAdvisory).not.toHaveBeenCalled();

    primeHappy();
    const controller = new AbortController();
    api.wait.mockImplementation(async (ms: number) => {
      now += ms;
      if (ms === 2100) controller.abort();
    });
    await expect(runGuardianReplay(vi.fn(), controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(api.execute).toHaveBeenCalledTimes(1);
    expect(api.read).toHaveBeenCalledTimes(1);
  });
});
