import first from "./fixtures/2026-12-06T1200Z.json";
import second from "./fixtures/2026-12-06T1800Z.json";
import third from "./fixtures/2026-12-07T0000Z.json";
import fourth from "./fixtures/2026-12-08T0000Z.json";
import fifth from "./fixtures/2026-12-09T0000Z.json";
import type { Mode } from "./schema";
import { normalize, replayTimes } from "./forecast";

const rawRuns = [first, second, third, fourth, fifth] as const;

export function replayRaw(step: 1 | 2 | 3, mode: Mode = "REPLAY"): unknown {
  return rawRuns[step - 1 + (mode === "WHIPSAW" ? 2 : 0)];
}

export function replaySnapshot(step: 1 | 2 | 3, mode: Mode = "REPLAY") {
  return normalize(replayRaw(step, mode), mode, replayTimes(mode)[step - 1]!);
}
