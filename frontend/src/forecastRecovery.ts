// Client-side, read-only recovery timing for a missing or stale LIVE forecast.
// Retries are spaced 15s, 60s, then every 5 minutes. Timers only fire while the
// page is visible, online and not already fetching.

export const FORECAST_RECOVERY_DELAYS_MS = [15_000, 60_000, 300_000] as const;

export function forecastRecoveryDelay(attempt: number) {
  const index = Number.isFinite(attempt) ? Math.max(0, Math.floor(attempt)) : 0;
  return FORECAST_RECOVERY_DELAYS_MS[Math.min(index, FORECAST_RECOVERY_DELAYS_MS.length - 1)]!;
}

export function needsForecastRecovery(
  mode: string,
  initialized: boolean,
  head: { isStale: boolean } | null | undefined
) {
  return mode === "LIVE" && initialized && (!head || head.isStale);
}

export interface ForecastRecoveryGuard {
  active: boolean;
  busy: boolean;
  visible: boolean;
  online: boolean;
}

export function canForecastRecover(guard: ForecastRecoveryGuard) {
  return guard.active && !guard.busy && guard.visible && guard.online;
}

export interface ForecastRecoveryState {
  active: boolean;
  key: string;
  busy: boolean;
}

export interface ForecastRecoveryOptions {
  retry: () => unknown;
  now?: () => number;
  isVisible?: () => boolean;
  isOnline?: () => boolean;
}

export interface ForecastRecovery {
  update: (state: ForecastRecoveryState) => void;
  check: () => void;
  dispose: () => void;
}

const defaultVisible = () => typeof document === "undefined" || document.visibilityState !== "hidden";
const defaultOnline = () => typeof navigator === "undefined" || navigator.onLine !== false;

export function createForecastRecovery(options: ForecastRecoveryOptions): ForecastRecovery {
  const now = options.now ?? (() => Date.now());
  const isVisible = options.isVisible ?? defaultVisible;
  const isOnline = options.isOnline ?? defaultOnline;

  let disposed = false;
  let active = false;
  let key: string | null = null;
  let busy = false;
  let attempt = 0;
  let hasDeadline = false;
  let deadline = 0;
  let inFlight = false;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancelTimer() {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  }

  function resetSchedule() {
    cancelTimer();
    attempt = 0;
    hasDeadline = false;
    deadline = 0;
    generation += 1;
  }

  function invoke() {
    if (disposed || inFlight || busy || !active || !hasDeadline) return;
    if (!isVisible() || !isOnline()) return;
    cancelTimer();
    hasDeadline = false;
    inFlight = true;
    const runGeneration = generation;
    let result: unknown;
    try {
      result = options.retry();
    } catch {
      result = undefined;
    }
    Promise.resolve(result).catch(() => undefined).then(() => {
      if (disposed) return;
      inFlight = false;
      if (!active) return;
      if (runGeneration === generation) {
        attempt = Math.min(attempt + 1, FORECAST_RECOVERY_DELAYS_MS.length - 1);
      } else {
        attempt = 0;
      }
      hasDeadline = true;
      deadline = now() + forecastRecoveryDelay(attempt);
      evaluate();
    });
  }

  function evaluate() {
    if (disposed) return;
    cancelTimer();
    if (!active) return;
    if (!hasDeadline) {
      hasDeadline = true;
      deadline = now() + forecastRecoveryDelay(attempt);
    }
    if (!canForecastRecover({ active, busy, visible: isVisible(), online: isOnline() }) || inFlight) return;
    const remaining = deadline - now();
    if (remaining <= 0) {
      invoke();
      return;
    }
    timer = setTimeout(() => {
      timer = undefined;
      evaluate();
    }, remaining);
  }

  return {
    update(next) {
      if (disposed) return;
      if (!next.active) {
        if (active || hasDeadline || timer !== undefined || attempt !== 0) {
          resetSchedule();
        }
        active = false;
        key = next.key;
        busy = next.busy;
        return;
      }
      if (!active || key !== next.key) resetSchedule();
      active = true;
      key = next.key;
      busy = next.busy;
      evaluate();
    },
    check() {
      evaluate();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      resetSchedule();
    }
  };
}
