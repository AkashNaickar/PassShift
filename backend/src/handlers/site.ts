import { GetObjectCommand } from "@aws-sdk/client-s3";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { s3 } from "../lib/s3";
import { env, log } from "../lib/logger";

const publicFiles = new Map([
  ["/index.html", "text/html; charset=utf-8"],
  ["/pass.svg", "image/svg+xml"],
  ["/pass-192.png", "image/png"],
  ["/pass-512.png", "image/png"],
  ["/manifest.webmanifest", "application/manifest+json"],
  ["/sw.js", "text/javascript"],
  ["/offline.html", "text/html; charset=utf-8"],
  ["/offline.css", "text/css"],
  ["/offline-shell.js", "text/javascript"]
]);

const assetTypes = new Map([
  ["js", "text/javascript"],
  ["css", "text/css"],
  ["woff2", "font/woff2"],
  ["woff", "font/woff"]
]);

export async function handler(event: APIGatewayProxyEventV2) {
  const start = Date.now();
  const path = event.rawPath === "/" ? "/index.html" : event.rawPath;
  const asset = /^\/assets\/[\w-]+\.(js|css|woff2?)$/.exec(path);
  const contentType = asset ? assetTypes.get(asset[1]!) : publicFiles.get(path);
  let statusCode = 404;
  try {
    if (!contentType) return { statusCode, body: "Unknown asset" };
    const bucket = env("BUCKET_NAME");
    const region = env("AWS_REGION");
    const file = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: `site${path}` }));
    if (!file.Body) throw new Error("Missing body");
    const body = Buffer.from(await file.Body.transformToByteArray()).toString("base64");
    statusCode = 200;
    return { statusCode, body, isBase64Encoded: true, headers: {
      "content-type": contentType,
      "cache-control": asset ? "public,max-age=31536000,immutable" : "no-cache",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "content-security-policy": `default-src 'self'; connect-src 'self' https://${bucket}.s3.${region}.amazonaws.com; media-src 'self' https://${bucket}.s3.${region}.amazonaws.com; font-src 'self' data:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'`
    } };
  } catch (err) {
    statusCode = err instanceof Error && ["NoSuchKey", "AccessDenied"].includes(err.name) ? 404 : 502;
    return { statusCode, body: "Asset unavailable" };
  } finally {
    log("SITE_REQUEST", { correlationId: event.requestContext.requestId, mode: null, runTimeUtc: null,
      invariantResult: String(statusCode), durationMs: Date.now() - start });
  }
}
