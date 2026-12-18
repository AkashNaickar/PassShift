import { createHash } from "node:crypto";
import { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { env } from "./logger";

export const s3 = new S3Client({});
const bucket = () => env("BUCKET_NAME");

export async function readJson(key: string): Promise<unknown> {
  const res = await s3.send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  if (!res.Body) throw new Error("Empty S3 response");
  return JSON.parse(await res.Body.transformToString());
}

export async function rawArchiveExists(key:string) {
  const found = await s3.send(new ListObjectsV2Command({Bucket:bucket(),Prefix:key,MaxKeys:1}));
  return found.Contents?.[0]?.Key === key;
}

// Conditional S3 PUT is the immutability guard. Bucket versioning alone permits replacement.
export async function writeOnce(key: string, value: unknown): Promise<boolean> {
  try {
    await s3.send(new PutObjectCommand({
      Bucket: bucket(), Key: key, Body: JSON.stringify(value), ContentType: "application/json",
      IfNoneMatch: "*"
    }));
    return true;
  } catch (e) {
    if (e instanceof Error && e.name === "PreconditionFailed") return false;
    throw e;
  }
}

export async function saveDiff(key: string, diff: unknown) {
  if (await writeOnce(key, diff)) return key;
  const payload = JSON.stringify(diff);
  if (JSON.stringify(await readJson(key)) === payload) return key;
  // An earlier attempt may have staged a different predecessor before losing its CAS.
  const hash = createHash("sha256").update(payload).digest("hex");
  const variant = key.replace(/\.json$/, "-" + hash + ".json");
  if (!await writeOnce(variant, diff) && JSON.stringify(await readJson(variant)) !== payload)
    throw new Error("Archived variant does not match staged decision");
  return variant;
}
