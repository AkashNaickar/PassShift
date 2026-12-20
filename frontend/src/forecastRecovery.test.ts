import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createForecastRecovery,
  forecastRecoveryDelay,
  needsForecastRecovery
} from "./forecastRecovery";

const start = Date.parse("2026-12-20T00:00:00Z");
const key = "2026-12-20";

function setup(retry: () => unknown = vi.fn(() => Promise.resolve())) {
  let visible = true;
  let online = true;
  const recovery = createForecastRecovery({
    retry,
    now: () => Date.now(),
    isVisible: () => visible,
    isOnline: () => online
  });
  return {
    recovery,
    retry,
    setVisible(next: boolean) { visible = next; },
    setOnline(next: boolean) { online = next; }
  };
}

describe("forecast recovery policy", () => {
  it("uses a bounded 15s, 60s, then 5 minute backoff schedule", () => {
    expect(forecastRecoveryDelay(0)).toBe(15_000);
    expect(forecastRecoveryDelay(1)).toBe(60_000);
    expect(forecastRecoveryDelay(2)).toBe(300_000);
    expect(forecastRecoveryDelay(3)).toBe(300_000);
    expect(forecastRecoveryDelay(100)).toBe(300_000);
  });

  it("only targets an initialized LIVE forecast with a missing or stale head", () => {
    expect(needsForecastRecovery("LIVE", true, null)).toBe(true);
    expect(needsForecastRecovery("LIVE", true, { isStale: true })).toBe(true);
    expect(needsForecastRecovery("LIVE", true, { isStale: false })).toBe(false);
    expect(needsForecastRecovery("LIVE", false, null)).toBe(false);
    expect(needsForecastRecovery("LIVE", false, { isStale: true })).toBe(false);
    expect(needsForecastRecovery("REPLAY", true, null)).toBe(false);
    expect(needsForecastRecovery("WHIPSAW", true, { isStale: true })).toBe(false);
  });
});

describe("forecast recovery scheduling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(start);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries at 15s, 60s, then every 5 minutes", async () => {
    const retry = vi.fn(() => Promise.resolve());
    const { recovery } = setup(retry);
    recovery.update({ active: true, key, busy: false });

    await vi.advanceTimersByTimeAsync(14_999);
    expect(retry).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(retry).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(59_999);
    expect(retry).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(retry).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(299_999);
    expect(retry).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(retry).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(300_000);
    expect(retry).toHaveBeenCalledTimes(4);
  });

  it("does not retry while hidden and retries on restoration only when due", async () => {
    const retry = vi.fn(() => Promise.resolve());
    const { recovery, setVisible } = setup(retry);
    recovery.update({ active: true, key, busy: false });

    await vi.advanceTimersByTimeAsync(5_000);
    setVisible(false);
    recovery.check();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(retry).not.toHaveBeenCalled();

    setVisible(true);
    recovery.check();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(retry).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(retry).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2_000);
    setVisible(false);
    recovery.check();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(retry).toHaveBeenCalledTimes(1);

    setVisible(true);
    recovery.check();
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it("does not retry while offline and retries on reconnect only when due", async () => {
    const retry = vi.fn(() => Promise.resolve());
    const { recovery, setOnline } = setup(retry);
    recovery.update({ active: true, key, busy: false });

    await vi.advanceTimersByTimeAsync(5_000);
    setOnline(false);
    recovery.check();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(retry).not.toHaveBeenCalled();

    setOnline(true);
    recovery.check();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("ignores restoration before the deadline and preserves the remaining delay", async () => {
    const retry = vi.fn(() => Promise.resolve());
    const { recovery, setOnline } = setup(retry);
    recovery.update({ active: true, key, busy: false });

    await vi.advanceTimersByTimeAsync(5_000);
    setOnline(false);
    recovery.check();
    await vi.advanceTimersByTimeAsync(5_000);
    setOnline(true);
    recovery.check();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(retry).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("never retries while busy or hidden and offline", async () => {
    const retry = vi.fn(() => Promise.resolve());
    const { recovery, setVisible, setOnline } = setup(retry);
    setVisible(false);
    setOnline(false);
    recovery.update({ active: true, key, busy: false });

    await vi.advanceTimersByTimeAsync(600_000);
    recovery.check();
    expect(retry).not.toHaveBeenCalled();

    setVisible(true);
    setOnline(true);
    recovery.update({ active: true, key, busy: true });
    await vi.advanceTimersByTimeAsync(600_000);
    recovery.check();
    expect(retry).not.toHaveBeenCalled();

    recovery.update({ active: true, key, busy: false });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("never overlaps retries while a retry is still in flight", async () => {
    let release!: () => void;
    const retry = vi.fn()
      .mockReturnValueOnce(new Promise<void>(resolve => { release = resolve; }))
      .mockResolvedValue(undefined);
    const { recovery, setVisible, setOnline } = setup(retry);
    recovery.update({ active: true, key, busy: false });

    await vi.advanceTimersByTimeAsync(15_000);
    expect(retry).toHaveBeenCalledTimes(1);

    recovery.update({ active: true, key, busy: false });
    setVisible(false);
    recovery.check();
    setVisible(true);
    setOnline(false);
    recovery.check();
    setOnline(true);
    recovery.check();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(retry).toHaveBeenCalledTimes(1);

    release();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(retry).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it("cancels timers and ignores late completion after cleanup", async () => {
    let release!: () => void;
    const retry = vi.fn(() => new Promise<void>(resolve => { release = resolve; }));
    const { recovery } = setup(retry);
    recovery.update({ active: true, key, busy: false });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(retry).toHaveBeenCalledTimes(1);

    recovery.dispose();
    release();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(retry).toHaveBeenCalledTimes(1);
    recovery.check();
    recovery.update({ active: true, key, busy: false });
    await vi.advanceTimersByTimeAsync(600_000);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("resets the schedule when the target changes or recovery is no longer needed", async () => {
    const retry = vi.fn(() => Promise.resolve());
    const { recovery } = setup(retry);
    recovery.update({ active: true, key, busy: false });

    await vi.advanceTimersByTimeAsync(15_000);
    expect(retry).toHaveBeenCalledTimes(1);

    recovery.update({ active: true, key: "2026-12-21", busy: false });
    await vi.advanceTimersByTimeAsync(14_999);
    expect(retry).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(retry).toHaveBeenCalledTimes(2);

    recovery.update({ active: false, key: "2026-12-21", busy: false });
    await vi.advanceTimersByTimeAsync(600_000);
    expect(retry).toHaveBeenCalledTimes(2);

    recovery.update({ active: true, key: "2026-12-21", busy: false });
    await vi.advanceTimersByTimeAsync(14_999);
    expect(retry).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(retry).toHaveBeenCalledTimes(3);
  });

  it("continues the bounded schedule after a failed retry", async () => {
    const retry = vi.fn(() => Promise.reject(new Error("offline")));
    const { recovery } = setup(retry);
    recovery.update({ active: true, key, busy: false });

    await vi.advanceTimersByTimeAsync(15_000);
    expect(retry).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(retry).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(retry).toHaveBeenCalledTimes(3);
  });
});
