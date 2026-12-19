import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { isDeepStrictEqual } from "node:util";
import { db } from "../lib/dynamo";
import { env } from "../lib/logger";

type Envelope = { version: number; profile: Record<string, unknown> | null };
const MAX_BODY_BYTES = 64 * 1024;
const MAX_DEPTH = 16;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const forbiddenKeys = new Set(["__proto__", "constructor", "prototype"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafeJson(value: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(item => isSafeJson(item, depth + 1));
  return isRecord(value) && Object.entries(value).every(([key, child]) =>
    !forbiddenKeys.has(key) && isSafeJson(child, depth + 1));
}

function decodeInput(body: string): { version: number; profile: Record<string, unknown> } | null {
  try {
    const input: unknown = JSON.parse(body);
    if (!isRecord(input) || Object.keys(input).length !== 2 ||
        typeof input.version !== "number" || !Number.isSafeInteger(input.version) || input.version < 0 ||
        input.version >= Number.MAX_SAFE_INTEGER || !isRecord(input.profile) || !isSafeJson(input.profile)) return null;
    return { version: input.version, profile: input.profile };
  } catch {
    return null;
  }
}

async function readProfile(owner: string): Promise<Envelope> {
  const { Item } = await db.send(new GetCommand({
    TableName: env("PROFILE_TABLE_NAME"), Key: { owner }, ConsistentRead: true
  }));
  if (!Item) return { version: 0, profile: null };
  const { version, profileJson } = Item;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1 || typeof profileJson !== "string") {
    throw new Error("Invalid stored profile");
  }
  const profile: unknown = JSON.parse(profileJson);
  if (!isRecord(profile) || !isSafeJson(profile)) throw new Error("Invalid stored profile");
  return { version, profile };
}

export async function handler(event: APIGatewayProxyEventV2WithJWTAuthorizer): Promise<APIGatewayProxyStructuredResultV2> {
  const started = Date.now();
  const respond = (statusCode: number, data: object): APIGatewayProxyStructuredResultV2 => {
    console.log(JSON.stringify({ event: "AccountProfile", correlationId: event.requestContext.requestId,
      statusCode, durationMs: Date.now() - started }));
    return { statusCode, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      body: JSON.stringify(data) };
  };

  // API Gateway validates the JWT's signature, issuer, audience, expiry and scope.
  const claims = event.requestContext.authorizer?.jwt?.claims;
  const owner = claims?.sub;
  if (claims?.token_use !== "access" || typeof owner !== "string" || !UUID.test(owner)) {
    return respond(401, { error: "AUTHENTICATION_REQUIRED" });
  }

  try {
    const method = event.requestContext.http.method;
    if (method === "GET") return respond(200, await readProfile(owner));
    if (method !== "PUT") return respond(405, { error: "METHOD_NOT_ALLOWED" });
    if (event.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return respond(415, { error: "JSON_REQUIRED" });
    }

    const rawBody = event.body ?? "";
    if (Buffer.byteLength(rawBody) > (event.isBase64Encoded ? 4 * Math.ceil(MAX_BODY_BYTES / 3) : MAX_BODY_BYTES)) {
      return respond(413, { error: "PROFILE_TOO_LARGE" });
    }
    const body = event.isBase64Encoded ? Buffer.from(rawBody, "base64").toString("utf8") : rawBody;
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) return respond(413, { error: "PROFILE_TOO_LARGE" });
    const input = decodeInput(body);
    if (!input) return respond(400, { error: "INVALID_PROFILE" });
    const version = input.version + 1;
    const profileJson = JSON.stringify(input.profile);
    const representation = { version, profile: input.profile };

    try {
      await db.send(new PutCommand({
        TableName: env("PROFILE_TABLE_NAME"),
        Item: { owner, version, profileJson },
        ...(input.version === 0 ? {
          ConditionExpression: "attribute_not_exists(#owner)",
          ExpressionAttributeNames: { "#owner": "owner" }
        } : {
          ConditionExpression: "#version = :expected",
          ExpressionAttributeNames: { "#version": "version" },
          ExpressionAttributeValues: { ":expected": input.version }
        })
      }));
      return respond(200, representation);
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "ConditionalCheckFailedException") throw error;
      const current = await readProfile(owner);
      // An immediate retry after a lost response is successful without another write.
      if (current.version === version && isDeepStrictEqual(current.profile, JSON.parse(profileJson))) {
        return respond(200, current);
      }
      return respond(409, { error: "PROFILE_VERSION_CONFLICT" });
    }
  } catch {
    return respond(500, { error: "PROFILE_UNAVAILABLE" });
  }
}
