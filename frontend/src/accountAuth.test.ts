import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authConfigured, getSession, googleConfigured, loadProfile, ProfileConflictError, saveProfile, signIn, signOut } from "./accountAuth";
import { emptyProfile, importGuest, syncEdits, tripId, type ProfileData } from "./profileStore";
import { handler } from "../../backend/src/handlers/profile";
import { db } from "../../backend/src/lib/dynamo";
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

const domain = "https://login.example.com";
const client = "example-client";
const origin = "https://app.example.com";
const storage = new Map<string, string>();
const assign = vi.fn();
const location = { origin, href: origin + "/" };
const replaceState = vi.fn((_state: unknown, _title: string, url: string) => { location.href = origin + url; });

beforeEach(() => {
  storage.clear();
  location.href = origin + "/";
  assign.mockClear();
  replaceState.mockClear();
  vi.stubEnv("VITE_COGNITO_DOMAIN", domain);
  vi.stubEnv("VITE_COGNITO_CLIENT_ID", client);
  vi.stubEnv("VITE_COGNITO_GOOGLE_ENABLED", "true");
  vi.stubEnv("VITE_API_BASE_URL", "https://api.example.com/");
  vi.stubGlobal("window", { location: { ...location, get href() { return location.href; }, assign }, history: { state: null, replaceState } });
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key)
  });
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function jwt(claims: object) {
  return "header." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".signature";
}

async function startCallback() {
  await signIn("google");
  const authorize = new URL(assign.mock.lastCall![0]);
  const state = authorize.searchParams.get("state");
  location.href = origin + "/?code=example&state=" + state + "&mode=live#trip";
  return authorize;
}

function tokenResponse(nonce: string | null, subject = "traveler-1") {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const common = { sub: subject, iss: "https://issuer.example.com", exp };
  const accessToken = jwt({ ...common, token_use: "access", client_id: client });
  return { accessToken, response: Response.json({
    access_token: accessToken,
    id_token: jwt({ ...common, token_use: "id", aud: client, nonce, email: "traveler@example.com" })
  }) };
}

describe("account authentication", () => {
  it("reports unavailable sign-in when configuration is absent", async () => {
    vi.stubEnv("VITE_COGNITO_DOMAIN", "");
    expect(authConfigured()).toBe(false);
    expect(googleConfigured()).toBe(false);
    await expect(getSession()).resolves.toBeNull();
    await expect(signIn("email")).rejects.toThrow("unavailable");
    expect(assign).not.toHaveBeenCalled();
  });

  it("offers Cognito email login and gates Google on its flag", async () => {
    vi.stubEnv("VITE_COGNITO_GOOGLE_ENABLED", "false");
    await expect(signIn("google")).rejects.toThrow("unavailable");
    await signIn("email");
    const authorize = new URL(assign.mock.calls[0]![0]);
    expect(authorize.pathname).toBe("/oauth2/authorize");
    expect(authorize.searchParams.get("identity_provider")).toBe("COGNITO");
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.searchParams.get("redirect_uri")).toBe(origin + "/");
  });

  it("exchanges a valid callback once, restores the session, and authenticates profile requests", async () => {
    const authorize = await startCallback();
    expect(authorize.searchParams.get("identity_provider")).toBe("Google");
    const token = tokenResponse(authorize.searchParams.get("nonce"));
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(token.response)
      .mockResolvedValueOnce(Response.json({ version: 0, profile: null }))
      .mockResolvedValueOnce(Response.json({ version: 1, profile: { name: "Traveler" } }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(Promise.all([getSession(), getSession()])).resolves.toEqual([
      { sub: "traveler-1", email: "traveler@example.com" }, { sub: "traveler-1", email: "traveler@example.com" }
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = fetchMock.mock.calls[0]![1].body as URLSearchParams;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body.get("code_verifier")!));
    expect(Buffer.from(digest).toString("base64url")).toBe(authorize.searchParams.get("code_challenge"));
    expect(location.href).toBe(origin + "/?mode=live#trip");
    await expect(getSession()).resolves.toMatchObject({ sub: "traveler-1" });
    await expect(loadProfile("traveler-1")).resolves.toEqual({ version: 0, profile: null });
    expect(fetchMock.mock.calls[1]![0]).toBe("https://api.example.com/v1/me");
    expect(fetchMock.mock.calls[1]![1].headers.get("Authorization")).toBe("Bearer " + token.accessToken);
    await expect(saveProfile(0, { name: "Traveler" }, "traveler-1")).resolves.toMatchObject({ version: 1 });
    expect(fetchMock.mock.calls[2]![1]).toMatchObject({ method: "PUT", body: JSON.stringify({ version: 0, profile: { name: "Traveler" } }) });
    await expect(saveProfile(0, null, "traveler-1")).rejects.toBeInstanceOf(ProfileConflictError);
    signOut();
    expect(storage.size).toBe(0);
    expect(new URL(assign.mock.calls[1]![0]).pathname).toBe("/logout");
    await expect(getSession()).resolves.toBeNull();
  });

  it("rejects a mismatched state before exchange and removes callback parameters", async () => {
    await startCallback();
    location.href = origin + "/?code=example&state=forged";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(getSession()).rejects.toThrow("could not be verified");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(location.href).toBe(origin + "/");
    expect(storage.size).toBe(0);
  });

  it("rejects an ID token with a forged nonce", async () => {
    await startCallback();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(tokenResponse("forged").response));
    await expect(getSession()).rejects.toThrow("could not be verified");
    expect(storage.size).toBe(0);
  });

  it("clears an unauthorized API session", async () => {
    const authorize = await startCallback();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(tokenResponse(authorize.searchParams.get("nonce")).response)
      .mockResolvedValueOnce(new Response(null, { status: 401 })));
    await getSession();
    await expect(loadProfile("traveler-1")).rejects.toThrow("session expired");
    expect(storage.size).toBe(0);
    await expect(getSession()).resolves.toBeNull();
  });

  it("clears a locally expired session without calling the API", async () => {
    const authorize = await startCallback();
    const fetchMock = vi.fn().mockResolvedValueOnce(tokenResponse(authorize.searchParams.get("nonce")).response);
    vi.stubGlobal("fetch", fetchMock);
    await getSession();
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3601 * 1000);
    try {
      await expect(getSession()).resolves.toBeNull();
      await expect(loadProfile("traveler-1")).rejects.toThrow("Please sign in");
      expect(storage.size).toBe(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      now.mockRestore();
    }
  });

  it("rejects an in-flight profile response after sign-out", async () => {
    const authorize = await startCallback();
    let complete!: (response: Response) => void;
    const delayed = new Promise<Response>(resolve => { complete = resolve; });
    const fetchMock = vi.fn().mockResolvedValueOnce(tokenResponse(authorize.searchParams.get("nonce")).response)
      .mockReturnValueOnce(delayed);
    vi.stubGlobal("fetch", fetchMock);
    await getSession();
    const result = loadProfile("traveler-1");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    signOut();
    complete(Response.json({ version: 1, profile: { private: true } }));
    await expect(result).rejects.toThrow("session has changed");
  });

  it("synchronizes guest data through the real profile handler and isolates a subsequent account", async () => {
    const first = "a0000000-0000-4000-8000-000000000001";
    const second = "a0000000-0000-4000-8000-000000000002";
    type Item = { owner: string; version: number; profileJson: string };
    const items = new Map<string, Item>();
    const tokens = new Map<string, string>();
    vi.stubEnv("PROFILE_TABLE_NAME", "contract-profiles");
    vi.stubEnv("VITE_API_BASE_URL", "");
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(db as { send(command: { input: Record<string, unknown> }): Promise<Record<string, unknown>> }, "send")
      .mockImplementation(async ({ input }) => {
        expect(input.TableName).toBe("contract-profiles");
        if (input.Key) return { Item: items.get((input.Key as {owner:string}).owner) };
        const item = input.Item as Item;
        const previous = items.get(item.owner);
        if (item.version === 1 ? previous : previous?.version !== item.version - 1) {
          throw Object.assign(new Error(), { name: "ConditionalCheckFailedException" });
        }
        items.set(item.owner, item);
        return {};
      });
    let exchangeResponse: Response;
    const fetchMock = vi.fn(async (url: string, options: RequestInit) => {
      if (url === domain + "/oauth2/token") return exchangeResponse;
      expect(url).toBe("/v1/me");
      const headers = new Headers(options.headers);
      const subject = tokens.get(headers.get("authorization") ?? "");
      if (!subject) return new Response(null, { status: 401 });
      const method = options.method!;
      const event = {
        headers: Object.fromEntries(headers), body: options.body, isBase64Encoded: false,
        requestContext: { requestId: "local-contract", http: { method },
          authorizer: { jwt: { claims: { token_use: "access", sub: subject }, scopes: ["openid"] } } }
      } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
      const result = await handler(event);
      expect(result.headers?.["cache-control"]).toBe("no-store");
      return new Response(result.body, { status: result.statusCode ?? 500 });
    });
    vi.stubGlobal("fetch", fetchMock);
    async function login(subject: string) {
      const authorize = await startCallback();
      const token = tokenResponse(authorize.searchParams.get("nonce"), subject);
      tokens.set("Bearer " + token.accessToken, subject);
      exchangeResponse = token.response;
      await expect(getSession()).resolves.toMatchObject({ sub: subject });
    }
    await login(first);
    expect(await loadProfile(first)).toEqual({ version: 0, profile: null });
    const selection = { mode: "LIVE", date: "2026-12-20", slot: 1, vehicle: "4X4", direction: "MANALI_TO_SISSU" } as const;
    const id = tripId(selection);
    const guest: ProfileData = { ...emptyProfile(), preferences: { language: "hi", selection },
      trips: [{ id, name: "हिमालय", selection, status: "saved", savedAt: "2026-12-19T01:00:00Z" }],
      alerts: [{ id: "alert", tripId: id, leg: "outbound", status: "active", consent: true }] };
    let injectedConflict = false;
    const imported = await syncEdits([profile => importGuest(profile, guest)], () => loadProfile(first), async (version, profile) => {
      if (!injectedConflict) {
        injectedConflict = true;
        await saveProfile(version, { ...emptyProfile(), preferences: { language: "en" } }, first);
        await expect(saveProfile(version, profile, first)).rejects.toBeInstanceOf(ProfileConflictError);
        throw new ProfileConflictError();
      }
      return saveProfile(version, profile, first);
    }, () => true);
    expect(imported).toEqual({ ...guest, preferences: { ...guest.preferences, language: "en" }, alerts: [] });
    expect(await loadProfile(first)).toEqual({ version: 2, profile: imported });
    signOut();
    await login(second);
    const calls = fetchMock.mock.calls.length;
    await expect(loadProfile(first)).rejects.toThrow("session has changed");
    await expect(saveProfile(2, imported, first)).rejects.toThrow("session has changed");
    expect(fetchMock.mock.calls).toHaveLength(calls);
    expect(await loadProfile(second)).toEqual({ version: 0, profile: null });
    await saveProfile(0, emptyProfile(), second);
    signOut();
    await login(first);
    expect(await loadProfile(first)).toEqual({ version: 2, profile: imported });
    expect(items.size).toBe(2);
  });
});
