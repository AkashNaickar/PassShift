import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { legacyPartition, partition, type CorridorDiff, type Suite, type Mode } from "@passshift/shared";
import type { EvidenceIds } from "./evidence";
import { env } from "./logger";

export const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
export const table = () => env("TABLE_NAME");
export const latestKey = (mode: Mode, replayId?: string) => ({ PK: partition(mode, replayId), SK: "LATEST" });

export type Published = CorridorDiff & Partial<EvidenceIds> & {
  windows: (CorridorDiff & Partial<EvidenceIds>)[];
  s3RawKey: string;
  s3DiffKey: string;
  originalDiffKey?: string;
  executionArn: string;
  lastAttemptUtc: string;
  publishedAtUtc: string;
  isStale: boolean;
  staleReason: string | null;
  lastErrorCode: string | null;
};

export async function latest(mode: Mode, replayId?: string): Promise<Published | undefined> {
  const result = await db.send(new GetCommand({
    TableName: table(), Key: latestKey(mode, replayId), ConsistentRead: true
  }));
  const head = result.Item as Published | undefined;
  if (mode !== "LIVE" || !head || head.comparisonRuns.length === 3) return head;
  // An already-published initialization can gain history without advancing LATEST.
  // Only read a supplement for this exact cycle. The head owns freshness metadata.
  const supplement = await db.send(new GetCommand({
    TableName: table(), Key: comparisonKey(head.runTimeUtc), ConsistentRead: true
  }));
  if (!supplement.Item) return head;
  const { diff, s3DiffKey, executionArn } = supplement.Item as {
    diff: Suite; s3DiffKey: string; executionArn: string;
  };
  return { ...head, ...diff, s3DiffKey, executionArn };
}

export const comparisonKey = (time: string) => ({ ...latestKey("LIVE"), SK: "COMPARISON#" + time });

export async function hasLiveRun(time: string) {
  const result = await db.send(new GetCommand({
    TableName: table(), Key: { ...latestKey("LIVE"), SK: "RUN#" + time },
    ProjectionExpression: "PK", ConsistentRead: true
  }));
  return !!result.Item;
}

// Readers stay on the previous dataset until the replacement has all three steps.
// Writers read the versioned partition directly and never reset a time fence.
export async function servingHead(mode:Mode, replayId?:string) {
  const head = await latest(mode,replayId);
  if (mode === "LIVE" || replayId || head?.comparisonRuns?.length === 3) return {head, legacy:false};
  const old = await db.send(new GetCommand({
    TableName:table(), Key:{PK:legacyPartition(mode),SK:"LATEST"}, ConsistentRead:true
  }));
  return old.Item ? {head:old.Item as Published,legacy:true} : {head,legacy:false};
}

export async function history(mode: Mode, limit: number, before?: string, replayId?: string, legacy=false): Promise<Published[]> {
  const result = await db.send(new QueryCommand({
    TableName: table(),
    KeyConditionExpression: "PK = :pk AND SK BETWEEN :start AND :end",
    ExpressionAttributeValues: {
      ":pk": legacy ? legacyPartition(mode) : partition(mode, replayId), ":start": "RUN#", ":end": "RUN#" + (before ?? "~")
    },
    Limit: limit, ScanIndexForward: false, ConsistentRead: true
  }));
  return (result.Items ?? []) as Published[];
}
