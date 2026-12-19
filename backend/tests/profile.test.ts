import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../src/lib/dynamo";
import { handler } from "../src/handlers/profile";

const owner = "a0000000-0000-4000-8000-000000000001";
const otherOwner = "a0000000-0000-4000-8000-000000000002";
const profile = { trips: [{ id: "trip-1" }], preferences: { language: "hi" } };
type Transport = { send(command: { input: Record<string, unknown> }): Promise<Record<string, unknown>> };
type Item = { owner: string; version: number; profileJson: string };
const event = (method: "GET" | "PUT", body?: unknown, subject = owner): APIGatewayProxyEventV2WithJWTAuthorizer => ({
  version: "2.0", routeKey: method + " /v1/me", rawPath: "/v1/me", rawQueryString: "",
  headers: { "content-type": "application/json", authorization: "Bearer should-never-be-logged" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  isBase64Encoded: false,
  requestContext: { accountId: "test", apiId: "test", domainName: "example.com", domainPrefix: "test",
    requestId: "request-1", routeKey: method + " /v1/me", stage: "$default", time: "test", timeEpoch: 0,
    http: { method, path: "/v1/me", protocol: "HTTP/2", sourceIp: "127.0.0.1", userAgent: "test" },
    authorizer: { jwt: { claims: { sub: subject, token_use: "access" }, scopes: ["openid"] } } }
});

function intercept() {
  const items = new Map<string, Item>();
  const send = vi.spyOn(db as Transport, "send").mockImplementation(async ({ input }) => {
    expect(input.TableName).toBe("private-profiles");
    if (input.Key) {
      expect(input.ConsistentRead).toBe(true);
      return { Item: items.get((input.Key as { owner: string }).owner) };
    }
    const item = input.Item as Item;
    const previous = items.get(item.owner);
    const matches = item.version === 1
      ? !previous && input.ConditionExpression === "attribute_not_exists(#owner)"
      : previous?.version === item.version - 1 && input.ConditionExpression === "#version = :expected" &&
        (input.ExpressionAttributeValues as Record<string, number>)[":expected"] === previous.version;
    if (!matches) throw Object.assign(new Error("Conditional write failed"), { name: "ConditionalCheckFailedException" });
    items.set(item.owner, item);
    return {};
  });
  return { send, items };
}

const request = async (requestEvent: APIGatewayProxyEventV2WithJWTAuthorizer) => {
  const result = await handler(requestEvent);
  expect(result.headers).toMatchObject({ "cache-control": "no-store" });
  return { status: result.statusCode, data: JSON.parse(result.body ?? "null") };
};

beforeEach(() => {
  vi.stubEnv("PROFILE_TABLE_NAME", "private-profiles");
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("owner-scoped account profile", () => {
  it("returns an empty initial profile and permits authenticated versioned writes", async () => {
    const { items } = intercept();
    expect(await request(event("GET"))).toEqual({ status: 200, data: { version: 0, profile: null } });
    expect(await request(event("PUT", { version: 0, profile }))).toEqual({ status: 200, data: { version: 1, profile } });
    const updated = { ...profile, trips: [] };
    expect(await request(event("PUT", { version: 1, profile: updated }))).toEqual({ status: 200, data: { version: 2, profile: updated } });
    expect(await request(event("GET"))).toEqual({ status: 200, data: { version: 2, profile: updated } });
    expect(items.get(owner)).toEqual({ owner, version: 2, profileJson: JSON.stringify(updated) });
    const logs = JSON.stringify(vi.mocked(console.log).mock.calls);
    for (const secret of [owner, "trip-1", "should-never-be-logged", "language"]) expect(logs).not.toContain(secret);
  });

  it("isolates callers and ignores spoofed identity in the request query", async () => {
    const { items } = intercept();
    await request(event("PUT", { version: 0, profile }, owner));
    const spoofed = event("GET", undefined, otherOwner);
    spoofed.queryStringParameters = { owner };
    spoofed.headers["x-owner"] = owner;
    expect(await request(spoofed)).toEqual({ status: 200, data: { version: 0, profile: null } });
    expect(await request(event("PUT", { version: 0, profile, owner }, otherOwner))).toMatchObject({ status: 400 });
    await request(event("PUT", { version: 0, profile: { trips: [] } }, otherOwner));
    expect(items.size).toBe(2);
    expect(await request(event("GET"))).toMatchObject({ data: { version: 1, profile } });
  });

  it("rejects an unsigned request, ID token, and invalid Cognito subject before touching storage", async () => {
    const { send } = intercept();
    const anonymous = event("GET");
    Object.assign(anonymous.requestContext, { authorizer: undefined });
    const id = event("GET");
    id.requestContext.authorizer.jwt.claims.token_use = "id";
    for (const invalid of [anonymous, id, event("GET", undefined, "someone@example.com")]) {
      expect(await request(invalid)).toMatchObject({ status: 401 });
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("makes a concurrent write conflict and an identical retry idempotent", async () => {
    const { items } = intercept();
    const first = event("PUT", { version: 0, profile });
    const second = event("PUT", { version: 0, profile: { trips: [] } });
    const results = await Promise.all([request(first), request(second)]);
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    expect(await request(event("PUT", { version: 0, profile: { preferences: profile.preferences, trips: profile.trips } })))
      .toEqual({ status: 200, data: { version: 1, profile } });
    expect(items.get(owner)?.version).toBe(1);
    await request(event("PUT", { version: 1, profile: { trips: [] } }));
    expect(await request(first)).toMatchObject({ status: 409 });
  });

  it("handles malformed, oversized or dangerous profile JSON before touching storage", async () => {
    const { send } = intercept();
    const badInputs = [null, {}, { version: -1, profile }, { version: Number.MAX_SAFE_INTEGER, profile },
      { version: 0, profile: [] }, { version: 0, profile: null },
      { version: 0, profile: JSON.parse('{"a":{"__proto__":{}}}') },
      { version: 0, profile: { a: { constructor: {} } } },
      { version: 0, profile: JSON.parse('{"a":'.repeat(18) + '0' + '}'.repeat(18)) }];
    for (const input of badInputs) expect(await request(event("PUT", input))).toMatchObject({ status: 400 });
    const malformed = event("PUT"); malformed.body = "{";
    expect(await request(malformed)).toMatchObject({ status: 400 });
    const overflow = event("PUT"); overflow.body = '{"version":0,"profile":{"a":1e999}}';
    expect(await request(overflow)).toMatchObject({ status: 400 });
    const oversized = event("PUT", { version: 0, profile: { note: "雪".repeat(24_000) } });
    expect(await request(oversized)).toMatchObject({ status: 413 });
    oversized.body = Buffer.from(oversized.body ?? "").toString("base64"); oversized.isBase64Encoded = true;
    expect(await request(oversized)).toMatchObject({ status: 413 });
    const wrongContent = event("PUT", { version: 0, profile }); wrongContent.headers["content-type"] = "text/plain";
    expect(await request(wrongContent)).toMatchObject({ status: 415 });
    expect(send).not.toHaveBeenCalled();
  });

  it("decodes an API Gateway base64 body and returns a safe storage error", async () => {
    const { send } = intercept();
    const encoded = event("PUT", { version: 0, profile });
    encoded.body = Buffer.from(encoded.body ?? "").toString("base64");
    encoded.isBase64Encoded = true;
    expect(await request(encoded)).toMatchObject({ status: 200 });
    send.mockRejectedValueOnce(new Error("private error detail"));
    expect(await request(event("GET"))).toEqual({ status: 500, data: { error: "PROFILE_UNAVAILABLE" } });
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain("private error detail");
  });
});
