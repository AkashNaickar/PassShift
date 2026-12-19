import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { HAZARD_PARTITION, HAZARD_TTL_SECONDS, HazardReportInput } from "@passshift/shared";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { db } from "../src/lib/dynamo";
import { createHazardReport, listHazardReports } from "../src/lib/hazards";
import { handler, route } from "../src/handlers/api";

const failure = (name: string) => Object.assign(new Error(name), { name });

beforeEach(() => {
  vi.stubEnv("TABLE_NAME", "passshift");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("hazard report validation and DynamoDB persistence", () => {
  it("validates checkpoint, hazard type and note limits", () => {
    expect(HazardReportInput.safeParse({ checkpointId: "south_portal", hazardType: "HEAVY_SLUSH" }).success).toBe(true);
    expect(HazardReportInput.safeParse({ checkpointId: "south_portal", hazardType: "HEAVY_SLUSH", note: "  slush at curve  " }).data)
      .toMatchObject({ note: "slush at curve" });
    expect(HazardReportInput.safeParse({ checkpointId: "unknown", hazardType: "HEAVY_SLUSH" }).success).toBe(false);
    expect(HazardReportInput.safeParse({ checkpointId: "sissu", hazardType: "METEOR" }).success).toBe(false);
    expect(HazardReportInput.safeParse({ checkpointId: "sissu", hazardType: "WHITEOUT", note: "x".repeat(241) }).success).toBe(false);
  });

  it("writes a 6-hour TTL item with source attribution", async () => {
    const send = vi.spyOn(db, "send").mockResolvedValue({} as never);
    const nowMs = Date.parse("2026-12-21T03:00:00.000Z");
    const result = await createHazardReport({ checkpointId: "dhundi", hazardType: "BLACK_ICE", note: "shaded bend" }, { nowMs });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected success");
    expect(result.ttlSeconds).toBe(HAZARD_TTL_SECONDS);
    expect(result.report).toMatchObject({ checkpointId: "dhundi", hazardType: "BLACK_ICE", note: "shaded bend", source: "DYNAMODB" });
    expect(Date.parse(result.report.expiresAt) - Date.parse(result.report.reportedAtUtc)).toBe(HAZARD_TTL_SECONDS * 1000);
    const command = send.mock.calls[0]![0] as PutCommand;
    expect(command).toBeInstanceOf(PutCommand);
    expect(command.input.TableName).toBe("passshift");
    const item = command.input.Item!;
    expect(item).toMatchObject({
      PK: HAZARD_PARTITION, checkpointId: "dhundi", hazardType: "BLACK_ICE",
      expiresAt: Math.floor(nowMs / 1000) + HAZARD_TTL_SECONDS, expiresAtIso: result.report.expiresAt
    });
    expect(item.SK).toMatch(/^HAZARD#2026-12-21T03:00:00\.000Z#/);
  });

  it("lists active reports newest first and drops expired or invalid rows", async () => {
    const nowMs = Date.parse("2026-12-21T05:00:00.000Z");
    const fresh = {
      id: "fresh", checkpointId: "north_portal", hazardType: "WHITEOUT",
      reportedAtUtc: "2026-12-21T04:30:00.000Z", expiresAtIso: "2026-12-21T10:30:00.000Z"
    };
    const old = {
      id: "old", checkpointId: "sissu", hazardType: "BLACK_ICE",
      reportedAtUtc: "2026-12-21T01:00:00.000Z", expiresAtIso: "2026-12-21T07:00:00.000Z"
    };
    const expired = {
      id: "expired", checkpointId: "sissu", hazardType: "WHITEOUT",
      reportedAtUtc: "2026-12-20T20:00:00.000Z", expiresAtIso: "2026-12-21T02:00:00.000Z"
    };
    const invalid = { id: 42, checkpointId: "sissu", hazardType: "WHITEOUT" };
    const send = vi.spyOn(db, "send").mockResolvedValue({ Items: [old, expired, fresh, invalid] } as never);
    const reports = await listHazardReports(nowMs);
    expect(reports.map(report => report.id)).toEqual(["fresh", "old"]);
    expect(reports.every(report => report.source === "DYNAMODB")).toBe(true);
    expect(send.mock.calls[0]![0]).toBeInstanceOf(QueryCommand);
  });

  it("rate-limits repeated submissions by IP through the cooldown table", async () => {
    const send = vi.spyOn(db, "send").mockRejectedValueOnce(failure("ConditionalCheckFailedException"));
    const result = await createHazardReport(
      { checkpointId: "solang", hazardType: "HEAVY_SLUSH" },
      { caller: { sourceIp: "203.0.113.9" }, nowMs: Date.now() }
    );
    expect(result).toMatchObject({ ok: false, code: 429 });
    expect(send.mock.calls[0]![0]).toBeInstanceOf(UpdateCommand);
    expect((send.mock.calls[0]![0] as UpdateCommand).input.Key?.PK).toMatch(/^COOLDOWN#HAZARD#/);
  });
});

describe("hazard API routes", () => {
  it("applies the submission cooldown to API Gateway requests before writing a report", async () => {
    const send = vi.spyOn(db, "send").mockRejectedValueOnce(failure("ConditionalCheckFailedException"));
    const event = {
      routeKey: "POST /api/hazards",
      rawPath: "/api/hazards",
      requestContext: { requestId: "hazard-test", http: { sourceIp: "198.51.100.4" } },
      body: JSON.stringify({ checkpointId: "south_portal", hazardType: "WHITEOUT" }),
      isBase64Encoded: false
    } as APIGatewayProxyEventV2;

    await expect(handler(event)).resolves.toMatchObject({ statusCode: 429 });
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.any(UpdateCommand));
  });

  it("validates JSON and payloads", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect((await route("POST /api/hazards", {}, "{bad") as { statusCode: number }).statusCode).toBe(400);
    const invalid = await route("POST /api/hazards", {}, JSON.stringify({ checkpointId: "moon", hazardType: "WHITEOUT" }));
    expect(invalid.statusCode).toBe(400);
    expect(JSON.parse(invalid.body)).toMatchObject({ error: expect.stringContaining("Invalid hazard report") });
  });

  it("creates and lists reports through the API contract", async () => {
    const send = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(db, "send").mockResolvedValue({ Items: [] } as never);
    const created = await route("POST /api/hazards", {},
      JSON.stringify({ checkpointId: "south_portal", hazardType: "TUNNEL_QUEUE_CLOSURE" }), { sourceIp: "198.51.100.4" });
    expect(created.statusCode).toBe(200);
    expect(JSON.parse(created.body)).toMatchObject({
      source: "DYNAMODB", ttlSeconds: 21600,
      report: { checkpointId: "south_portal", hazardType: "TUNNEL_QUEUE_CLOSURE" }
    });
    const listed = await route("GET /api/hazards", {}, "");
    expect(listed.statusCode).toBe(200);
    expect(JSON.parse(listed.body)).toMatchObject({ reports: [], source: "DYNAMODB" });
    expect(send).toHaveBeenCalled();
  });
});
