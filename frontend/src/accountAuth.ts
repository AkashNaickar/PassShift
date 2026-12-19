type Identity = { sub: string; email?: string };
type ProfileResult = { version: number; profile: unknown };
type Pending = { state: string; nonce: string; verifier: string; created: number; redirect: string; client: string; domain: string };
type Session = { accessToken: string; expires: number; identity: Identity; client: string; domain: string };

const pendingKey = "passshift.oauth.pending";
const sessionKey = "passshift.oauth.session";
let callback: Promise<Session | null> | undefined;
let generation = 0;

function config() {
  const domain = import.meta.env.VITE_COGNITO_DOMAIN?.trim();
  const client = import.meta.env.VITE_COGNITO_CLIENT_ID?.trim();
  if (!domain || !client) return null;
  try {
    const url = new URL(domain.includes("://") ? domain : "https://" + domain);
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return { domain: url.origin, client };
  } catch {
    return null;
  }
}

export function authConfigured(): boolean {
  return config() !== null;
}

export function googleConfigured(): boolean {
  return authConfigured() && import.meta.env.VITE_COGNITO_GOOGLE_ENABLED === "true";
}

function requiredConfig() {
  const settings = config();
  if (!settings) throw new Error("Account sign-in is unavailable on this installation.");
  return settings;
}

const redirectUri = () => window.location.origin + "/";

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomToken() {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

function readStored<T>(key: string): T | null {
  try {
    const value = sessionStorage.getItem(key);
    return value ? JSON.parse(value) as T : null;
  } catch {
    sessionStorage.removeItem(key);
    return null;
  }
}

export async function signIn(provider: "email" | "google"): Promise<void> {
  const { domain, client } = requiredConfig();
  if (provider === "google" && !googleConfigured()) throw new Error("Google sign-in is unavailable.");
  const pending: Pending = {
    state: randomToken(), nonce: randomToken(), verifier: randomToken(),
    created: Date.now(), redirect: redirectUri(), client, domain
  };
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pending.verifier))));
  const query = new URLSearchParams({
    response_type: "code", client_id: client, redirect_uri: pending.redirect,
    scope: "openid email", state: pending.state, nonce: pending.nonce,
    code_challenge_method: "S256", code_challenge: challenge,
    identity_provider: provider === "google" ? "Google" : "COGNITO"
  });
  sessionStorage.setItem(pendingKey, JSON.stringify(pending));
  window.location.assign(domain + "/oauth2/authorize?" + query);
}

function claims(token: string): Record<string, unknown> {
  const payload = token.split(".")[1];
  if (!payload) throw new Error("Invalid sign-in token.");
  const bytes = Uint8Array.from(atob(payload.replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
}

function cleanCallback(url: URL) {
  const clean = new URL(url);
  for (const key of ["code", "state", "error", "error_description"]) clean.searchParams.delete(key);
  window.history.replaceState(window.history.state, "", clean.pathname + clean.search + clean.hash);
}

async function exchange(url: URL): Promise<Session> {
  const pending = readStored<Pending>(pendingKey);
  sessionStorage.removeItem(pendingKey);
  sessionStorage.removeItem(sessionKey);
  cleanCallback(url);
  const { domain, client } = requiredConfig();
  if (!pending || pending.client !== client || pending.domain !== domain || pending.redirect !== redirectUri() ||
      !pending.verifier || !pending.nonce || !pending.state || url.searchParams.get("state") !== pending.state) {
    throw new Error("Sign-in session could not be verified. Please sign in again.");
  }
  if (Date.now() - pending.created > 15 * 60 * 1000) throw new Error("Sign-in session expired. Please sign in again.");
  const code = url.searchParams.get("code");
  if (!code || url.searchParams.has("error")) throw new Error("Sign-in was cancelled or unsuccessful.");
  const startingGeneration = generation;
  const response = await fetch(domain + "/oauth2/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code", client_id: client, code, redirect_uri: pending.redirect,
      code_verifier: pending.verifier
    }),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error("Sign-in could not be completed. Please sign in again.");
  const tokens = await response.json() as { id_token?: string; access_token?: string };
  if (!tokens.id_token || !tokens.access_token) throw new Error("Sign-in returned an incomplete session.");
  const id = claims(tokens.id_token);
  const access = claims(tokens.access_token);
  // These claims come directly from the configured HTTPS token endpoint. API Gateway
  // independently verifies the signed access token on every protected request.
  if (id.nonce !== pending.nonce || id.aud !== client || id.token_use !== "id" ||
      typeof id.sub !== "string" || !id.sub || access.sub !== id.sub ||
      access.client_id !== client || access.token_use !== "access" || access.iss !== id.iss ||
      typeof id.exp !== "number" || typeof access.exp !== "number") {
    throw new Error("Sign-in token could not be verified.");
  }
  const expires = Math.min(id.exp, access.exp) * 1000;
  if (!Number.isFinite(expires) || expires <= Date.now()) throw new Error("Sign-in session expired.");
  if (generation !== startingGeneration) throw new Error("Sign-in was cancelled.");
  const identity: Identity = { sub: id.sub };
  if (typeof id.email === "string") identity.email = id.email;
  const session = { accessToken: tokens.access_token, expires, identity, client, domain };
  sessionStorage.setItem(sessionKey, JSON.stringify(session));
  return session;
}

async function currentSession(): Promise<Session | null> {
  if (callback) return callback;
  const url = new URL(window.location.href);
  if (url.searchParams.has("code") || url.searchParams.has("error")) {
    callback = exchange(url).finally(() => { callback = undefined; });
    return callback;
  }
  const session = readStored<Session>(sessionKey);
  const settings = config();
  if (session && settings && session.client === settings.client && session.domain === settings.domain &&
      typeof session.accessToken === "string" && typeof session.identity?.sub === "string" &&
      Number.isFinite(session.expires) && session.expires > Date.now()) return session;
  if (session) sessionStorage.removeItem(sessionKey);
  return null;
}

export async function getSession(): Promise<Identity | null> {
  return (await currentSession())?.identity ?? null;
}

export function signOut(): void {
  generation++;
  sessionStorage.removeItem(sessionKey);
  sessionStorage.removeItem(pendingKey);
  const settings = config();
  if (settings) {
    const query = new URLSearchParams({ client_id: settings.client, logout_uri: redirectUri() });
    window.location.assign(settings.domain + "/logout?" + query);
  }
}

export class ProfileConflictError extends Error {
  constructor() {
    super("Your account profile changed. Reload it before saving again.");
    this.name = "ProfileConflictError";
  }
}

async function profileRequest(subject: string, input?: { version: number; profile: unknown }): Promise<ProfileResult> {
  const startingGeneration = generation;
  const session = await currentSession();
  if (!session) throw new Error("Please sign in to access your account profile.");
  const active = () => generation === startingGeneration &&
    readStored<Session>(sessionKey)?.accessToken === session.accessToken;
  if (session.identity.sub !== subject || !active()) throw new Error("Your session has changed.");
  const base = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
  const headers = new Headers({ Authorization: "Bearer " + session.accessToken });
  if (input) headers.set("Content-Type", "application/json");
  const response = await fetch(base + "/v1/me", {
    method: input ? "PUT" : "GET", headers,
    ...(input ? { body: JSON.stringify(input) } : {}),
    signal: AbortSignal.timeout(12000)
  });
  if (!active()) throw new Error("Your session has changed.");
  if (response.status === 409) throw new ProfileConflictError();
  if (response.status === 401) {
    const stored = readStored<Session>(sessionKey);
    if (stored?.accessToken === session.accessToken) sessionStorage.removeItem(sessionKey);
    throw new Error("Your session expired. Please sign in again.");
  }
  if (!response.ok) throw new Error("Account profile request failed (HTTP " + response.status + ").");
  const result = await response.json() as ProfileResult;
  if (!active()) throw new Error("Your session has changed.");
  if (!Number.isSafeInteger(result.version) || result.version < 0 || !Object.hasOwn(result, "profile")) {
    throw new Error("Account profile response was invalid.");
  }
  return result;
}

export function loadProfile(subject: string): Promise<ProfileResult> {
  return profileRequest(subject);
}

export function saveProfile(version: number, profile: unknown, subject: string): Promise<ProfileResult> {
  return profileRequest(subject, { version, profile });
}
