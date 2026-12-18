import { TransactWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import {
  canPublish, computeLiveHorizon, computeSuite, diffKey, FENCE, isoTime, windowFor, rawKey, replayTimes, RUN_MS, RUN_ONCE,
  type Frame
} from "@passshift/shared";
import { comparisonKey, db, history, latest, latestKey, table, type Published } from "../lib/dynamo";
import { emitMetric, log, traced, type Archived } from "../lib/logger";
import { readJson, saveDiff } from "../lib/s3";
import { sealSuite } from "../lib/evidence";

// A transaction cancellation cannot prove an individual ConditionalCheckFailedException.
// For an already-obsolete candidate exercise the fence directly against the actual table.
async function rejectOld(input: Archived, head: Published) {
  const { request: { mode }, runTimeUtc, executionArn } = input;
  if (canPublish(head.runTimeUtc, runTimeUtc)) throw new Error("Probe must be older than LATEST");
  const start = Date.now();
  try {
    await db.send(new UpdateCommand({
      TableName: table(), Key: latestKey(mode, input.request.replayId),
      UpdateExpression: "SET runTimeUtc = runTimeUtc",
      ConditionExpression: FENCE,
      ExpressionAttributeValues: { ":newRunTimeUtc": runTimeUtc }
    }));
  } catch (e) {
    if (!(e instanceof Error && e.name === "ConditionalCheckFailedException")) throw e;
    const result = { status: input.request.race && head.runTimeUtc === runTimeUtc ?
      "REJECTED_CONCURRENT_HEAD" : "REJECTED_OUT_OF_ORDER", errorCode: e.name,
      attemptedRunTimeUtc: runTimeUtc, currentRunTimeUtc: head.runTimeUtc, runTimeUtc, mode };
    log("STALE_RUN_REJECTED", { correlationId: executionArn, mode, runTimeUtc,
      invariantResult: result.status, durationMs: Date.now() - start }, result);
    return result;
  }
  throw new Error("Monotonic fence invariant violated");
}

export async function publish(input: Archived & {targetDate?:string}) {
  const { request: { mode }, runTimeUtc, s3RawKey, executionArn, startedAt } = input;
  const { replayId } = input.request;
  const head = await latest(mode, replayId);
  const repair = mode === "LIVE" && head?.runTimeUtc === runTimeUtc &&
    !input.request.simulateOutOfOrder && (head.comparisonRuns.length < 3 || !!input.backfill?.length);
  if (head && !repair && !canPublish(head.runTimeUtc, runTimeUtc)) return rejectOld(input, head);
  if (input.request.simulateOutOfOrder) throw new Error("Missing fence baseline");
  if (mode !== "LIVE") {
    const times = replayTimes(mode);
    const step = input.request.runStep ?? 1;
    if (runTimeUtc !== times[step - 1] || head?.runTimeUtc !== times[step - 2]) {
      return { status: "REPLAY_STEP_REQUIRED", mode, runTimeUtc };
    }
  }

  // Bound the consistent query to the head we observed. A concurrent successor invalidates the CAS.
  const records = head ? await history(mode, repair ? 3 : 2, head.runTimeUtc, replayId) : [];
  if (head && records[0]?.runTimeUtc !== head.runTimeUtc) throw new Error("Inconsistent run history");
  const current = {raw: await readJson(s3RawKey), runTimeUtc};
  // A daily rollover must compare identical valid hours, never yesterday against today.
  const previous: Frame[] = [];
  const missing = new Set<string>();
  for (const offset of [1, 2]) {
    const time = isoTime(Date.parse(runTimeUtc) - offset * RUN_MS * (mode === "WHIPSAW" ? 4 : 1));
    const known = records.find(r => r.runTimeUtc === time);
    if (!known && mode !== "LIVE") break;
    if (!known && !input.backfill?.includes(time)) throw new Error("Incomplete LIVE comparison: " + time);
    const key = known?.s3RawKey ?? rawKey(mode, time);
    previous.unshift({raw: await readJson(key), runTimeUtc: time});
    if (!known) missing.add(time);
  }
  if (repair && !missing.size && head.comparisonRuns.length === 3) return rejectOld(input, head);
  const diff = sealSuite(computeSuite(mode, current, previous));
  // Replay sessions share immutable captured inputs, but their publications expire separately.
  const publicationKey = replayId ? `diffs/replay-sessions/${replayId}/${mode}/${runTimeUtc}.json` :
    diffKey(mode, runTimeUtc);
  const s3DiffKey = await saveDiff(publicationKey, diff);
  const item: Published = {
    ...diff, s3RawKey, s3DiffKey, executionArn, lastAttemptUtc: startedAt,
    ...(!replayId && mode !== "LIVE" && s3DiffKey !== publicationKey ? {originalDiffKey:publicationKey} : {}),
    publishedAtUtc: new Date().toISOString(), isStale: false, staleReason: null, lastErrorCode: null
  };
  const horizon = mode === "LIVE" && input.targetDate && !repair ?
    computeLiveHorizon(current,previous,input.targetDate) : [];
  const portalSwings = [...diff.windows,...horizon.flatMap(({suite}) => suite?.windows ?? [])]
    .flatMap(window => window.checkpoints.filter(p => p.id === "south" || p.id === "north")
      .map(p => Math.abs(p.snowfallDeltaCm ?? 0)));
  emitMetric("MaxPortalSwingCm",Math.max(0,...portalSwings),"None",{mode});
  const dated = await Promise.all(horizon.flatMap(({windowDate,suite}) => {
    if (!suite) return [];
    const sealed = sealSuite(suite);
    const artifact = "diffs/LIVE/date/" + windowDate + "/" + runTimeUtc + ".json";
    return [saveDiff(artifact,sealed).then(s3DiffKey => {
      const key = latestKey("LIVE",undefined,windowDate);
      const record = {...key,...item,...sealed,targetDate:windowDate,s3DiffKey};
      return [
        { Put:{ TableName:table(), Item:record, ConditionExpression:FENCE,
          ExpressionAttributeValues:{":newRunTimeUtc":runTimeUtc} } },
        { Put:{ TableName:table(), Item:{...record,SK:"RUN#" + runTimeUtc}, ConditionExpression:RUN_ONCE } }
      ];
    })];
  }));
  const key = latestKey(mode, replayId);
  // Store missing history in the same transaction. Never move LATEST backwards to seed it.
  const seeded = await Promise.all(previous.flatMap((snapshot, index) => {
    const time = snapshot.runTimeUtc;
    if (!missing.has(time)) return [];
    const prior = sealSuite(computeSuite(mode, snapshot, previous.slice(0, index), windowFor(mode,runTimeUtc)));
    return [saveDiff(diffKey(mode, time), prior).then(artifact => ({ Put: {
      TableName: table(), ConditionExpression: RUN_ONCE,
      Item: { ...key, SK: "RUN#" + time, ...item, ...prior, backfilled: true,
        s3RawKey: rawKey(mode, time), s3DiffKey: artifact }
    } }))];
  }));
  const expiry = replayId ? { expiresAt: Math.floor(Date.now() / 1000) + 86400 } : {};
  const guard = head ? "runTimeUtc = :observed" : "attribute_not_exists(PK)";
  try {
    await db.send(new TransactWriteCommand({
      // Same-cycle repairs are insert-only. Even a late repair cannot modify a newer head.
      TransactItems: repair ? [
        ...seeded,
        ...(head.comparisonRuns.length < 3 ? [{ Put: {
          TableName: table(), ConditionExpression: RUN_ONCE,
          Item: { ...comparisonKey(runTimeUtc), diff, s3DiffKey, executionArn }
        } }] : [])
      ] : [
        { Put: {
          TableName: table(), Item: { ...key, ...item, ...expiry },
          ConditionExpression: "(" + FENCE + ") AND " + guard,
          ExpressionAttributeValues: {
            ":newRunTimeUtc": runTimeUtc, ...(head ? { ":observed": head.runTimeUtc } : {})
          }
        } },
        { Put: {
          TableName: table(), Item: { ...key, SK: "RUN#" + runTimeUtc, ...item, ...expiry },
          ConditionExpression: RUN_ONCE
        } },
        ...seeded,
        ...dated.flat()
      ]
    }));
  } catch (e) {
    if (e instanceof Error && (e.name === "ConditionalCheckFailedException" || e.name === "TransactionCanceledException"))
      emitMetric("ConditionalFenceRejects", 1, "Count", {mode});
    if (!(e instanceof Error && e.name === "TransactionCanceledException")) throw e;
    const winner = await latest(mode, replayId);
    if (winner && !canPublish(winner.runTimeUtc, runTimeUtc)) return rejectOld(input, winner);
    // Retry the whole read/compute/publish task with the actual winner as predecessor.
    throw Object.assign(new Error("Publication conflict"), { name: "PublicationConflict" });
  }
  emitMetric("PublishOutcome", 1, "Count", {mode, outcome:repair ? "BACKFILLED" : "PUBLISHED"});
  return { status: repair ? "BACKFILLED" : "PUBLISHED", mode, signal: item.signal, runTimeUtc, s3RawKey, s3DiffKey,
    decisionDigests:diff.windows.map(w=>w.decisionDigest) };
}

export const handler = traced("PUBLISH", publish);
