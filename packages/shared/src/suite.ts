import { computeCorridorDiff } from "./diff";
import { crossingDates, istDate, MissingCrossingData, normalize, RUN_MS, windowFor } from "./forecast";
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

export function computeLiveHorizon(current: Frame, previous: Frame[] = [],
  firstDate = istDate(Date.now())) {
  const newestFirst = [...previous].sort((a,b) => Date.parse(b.runTimeUtc) - Date.parse(a.runTimeUtc));
  return crossingDates(firstDate).map(windowDate => {
    try {
      // Retain only contiguous predecessors with complete data for this target date.
      const comparable: Frame[] = [];
      for (const predecessor of newestFirst.slice(0, 2)) {
        if (Date.parse(current.runTimeUtc) - Date.parse(predecessor.runTimeUtc) !== (comparable.length + 1) * RUN_MS) break;
        try {
          windows.forEach((_, slot) => normalize(predecessor.raw, "LIVE", predecessor.runTimeUtc, windowDate, slot));
        } catch (error) {
          if (error instanceof MissingCrossingData) break;
          throw error;
        }
        comparable.unshift(predecessor);
      }
      return {windowDate, suite:computeSuite("LIVE", current, comparable, windowDate)};
    } catch (error) {
      if (!(error instanceof MissingCrossingData)) throw error;
      return {windowDate, suite:null};
    }
  });
}
