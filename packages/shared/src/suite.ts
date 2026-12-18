import { computeCorridorDiff } from "./diff";
import { normalize, windowFor } from "./forecast";
import { windows } from "./driver";
import type { Mode } from "./schema";

export interface Frame { raw: unknown; runTimeUtc: string }

export function computeSuite(mode: Mode, current: Frame, previous: Frame[] = [],
  day = windowFor(mode, current.runTimeUtc)) {
  const slots = windows.map((_, slot) => {
    const read = (frame: Frame) => normalize(frame.raw, mode, frame.runTimeUtc, day, slot);
    return computeCorridorDiff(read(current), previous.map(read));
  });
  // Keep the first window at the top level for existing API clients.
  return { ...slots[0]!, windows: slots };
}
export type Suite = ReturnType<typeof computeSuite>;
