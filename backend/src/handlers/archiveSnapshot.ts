import { normalize, rawKey } from "@passshift/shared";
import { traced, type Run } from "../lib/logger";
import { writeOnce } from "../lib/s3";

export const handler = traced("ARCHIVE_SNAPSHOT", async (input: Run & {
  raw?: unknown; archive?: { time: string; raw: unknown }[]; archivedCycles?:string[]
}) => {
  const { raw, archive = [], archivedCycles = [], ...run } = input;
  if (run.request.simulateOutOfOrder) return { ...run, s3RawKey: "", status: "FENCE_PROBE" };
  normalize(raw, run.request.mode, run.runTimeUtc);
  const s3RawKey = rawKey(run.request.mode, run.runTimeUtc);
  const backfill = await Promise.all(archive.map(async entry => {
    normalize(entry.raw, "LIVE", entry.time);
    await writeOnce(rawKey("LIVE", entry.time), entry.raw);
    return entry.time;
  }));
  const created = await writeOnce(s3RawKey, raw);
  return { ...run, s3RawKey, backfill:[...backfill,...archivedCycles],
    status: created ? "ARCHIVED" : "ALREADY_ARCHIVED" };
});
