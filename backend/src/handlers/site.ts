import { GetObjectCommand } from "@aws-sdk/client-s3";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { s3 } from "../lib/s3";
import { env, log } from "../lib/logger";

const types: Record<string, string> = {
  html: "text/html; charset=utf-8", svg: "image/svg+xml", css: "text/css",
  js: "text/javascript", woff2: "font/woff2", woff: "font/woff"
};

export async function handler(event: APIGatewayProxyEventV2) {
  const start = Date.now();
  const path = event.rawPath === "/" ? "/index.html" : event.rawPath;
  let statusCode = 404;
  try {
    if (!/^\/(index\.html|pass\.svg|assets\/[\w-]+\.(js|css|woff2?))$/.test(path)) {
      return { statusCode, body: "Unknown asset" };
    }
    const file = await s3.send(new GetObjectCommand({ Bucket: env("BUCKET_NAME"), Key: "site" + path }));
    if (!file.Body) throw new Error("Missing body");
    const body = Buffer.from(await file.Body.transformToByteArray()).toString("base64");
    statusCode = 200;
    return { statusCode, body, isBase64Encoded: true, headers: {
      "content-type": types[path.split(".").at(-1)!],
      "cache-control": path.startsWith("/assets/") ? "public,max-age=31536000,immutable" : "no-cache",
      "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
      "content-security-policy": `default-src 'self'; media-src 'self' https://${env('BUCKET_NAME')}.s3.${env('AWS_REGION')}.amazonaws.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'`
    } };
  } catch (err) {
    statusCode = err instanceof Error && ["NoSuchKey", "AccessDenied"].includes(err.name) ? 404 : 502;
    return { statusCode, body: "Asset unavailable" };
  } finally {
    log("SITE_REQUEST", { correlationId: event.requestContext.requestId, mode: null, runTimeUtc: null,
      invariantResult: String(statusCode), durationMs: Date.now() - start });
  }
}
