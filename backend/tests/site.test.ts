import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handler } from "../src/handlers/site";
import { s3 } from "../src/lib/s3";

const request = (rawPath: string) => ({ rawPath, requestContext: { requestId: "legacy-site-test" } }) as APIGatewayProxyEventV2;

beforeEach(() => {
  vi.stubEnv("BUCKET_NAME", "forecast-bucket");
  vi.stubEnv("AWS_REGION", "ap-south-1");
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("legacy site serving", () => {
  it.each([
    ["/", "/index.html", "text/html; charset=utf-8", "no-cache"],
    ["/sw.js", "/sw.js", "text/javascript", "no-cache"],
    ["/manifest.webmanifest", "/manifest.webmanifest", "application/manifest+json", "no-cache"],
    ["/assets/index-ABC.js", "/assets/index-ABC.js", "text/javascript", "public,max-age=31536000,immutable"]
  ])("serves %s from the private site prefix", async (path, objectPath, contentType, cacheControl) => {
    const send = vi.spyOn(s3, "send").mockResolvedValue({
      Body: { transformToByteArray: async () => Buffer.from("site response") }
    } as never);

    await expect(handler(request(path))).resolves.toMatchObject({
      statusCode: 200,
      body: Buffer.from("site response").toString("base64"),
      isBase64Encoded: true,
      headers: { "content-type": contentType, "cache-control": cacheControl }
    });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      input: { Bucket: "forecast-bucket", Key: `site${objectPath}` }
    }));
  });

  it.each(["/unknown.html", "/assets/source.js.map", "/v1/corridor/latest", "/assets/../index.html"])(
    "rejects %s without reading S3", async (path) => {
      const send = vi.spyOn(s3, "send").mockRejectedValue(new Error("Unexpected S3 read"));
      await expect(handler(request(path))).resolves.toMatchObject({ statusCode: 404 });
      expect(send).not.toHaveBeenCalled();
    }
  );

  it.each([["NoSuchKey", 404], ["AccessDenied", 404], ["ServiceUnavailable", 502]])(
    "maps %s to HTTP %s", async (name, statusCode) => {
      vi.spyOn(s3, "send").mockRejectedValue(Object.assign(new Error("S3 read error"), { name }));
      await expect(handler(request("/"))).resolves.toMatchObject({ statusCode });
    }
  );
});
