// Fork: signs in to a self-hosted relay, like apps/mobile's features/cloud/selfHostedAuth.ts.
import * as Base64Url from "effect/encoding/Base64Url";
import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";
import { t3Platform, toArrayBuffer } from "../platform/native.ts";
import { RELAY_URL, SELF_HOSTED_AUTH } from "./config.ts";

export interface SelfHostedAccount {
  readonly id: string;
  readonly email?: string;
}
interface StoredSession {
  readonly account: SelfHostedAccount;
  readonly relayUrl: string;
  readonly refreshToken: string;
  /** The account's fleet key, fetched once from one of the owner's machines. It never expires. */
  readonly fleetKey?: string;
}
interface PendingSignIn {
  readonly codeVerifier: string;
  readonly relayUrl: string;
}
interface AuthState {
  readonly account: SelfHostedAccount | null;
  /** Why the last sign-in that returned from the browser failed. */
  readonly error: string | null;
}

const SESSION_KEY = "t3-connect-self-hosted-session-v1";
const PENDING_KEY = "t3-connect-self-hosted-sign-in-v1";
const SIGNED_OUT = "signed-out";
const REDIRECT_URI = "t3nitro://connect-auth/callback";

let state: AuthState = { account: null, error: null };
let loaded = false;
let stored: StoredSession | null = null;
let signedOut = false;
let access: { readonly token: string; readonly expiresAt: number } | null = null;
let refreshing: Promise<string | null> | null = null;
/** Bumped when the session is replaced or ended, so late responses cannot bring the old one back. */
let epoch = 0;
const listeners = new Set<() => void>();

function publish(next: AuthState): void {
  state = next;
  for (const listener of listeners) listener();
}

export const getSelfHostedAuth = () => state;

export function subscribeSelfHostedAuth(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function parseStored<T extends { readonly relayUrl: string }>(raw: string | undefined): T | null {
  if (raw === undefined) return null;
  try {
    const value = JSON.parse(raw) as T | null;
    return value !== null && value.relayUrl === RELAY_URL ? value : null;
  } catch {
    return null;
  }
}

/** Reads the saved session. Throws while secure storage is unavailable, so callers can retry. */
export function loadSelfHostedAuth(): void {
  if (loaded) return;
  const raw = t3Platform().getSecureItem(SESSION_KEY);
  loaded = true;
  signedOut = raw === SIGNED_OUT;
  stored = parseStored<StoredSession>(raw);
  publish({ account: stored?.account ?? null, error: null });
}

async function request(
  path: string,
  init: { readonly method?: string; readonly token?: string; readonly body?: unknown } = {},
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    return await fetch(new URL(path, RELAY_URL).toString(), {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: {
        ...(init.token === undefined ? {} : { authorization: `Bearer ${init.token}` }),
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
}

const invalidResponse = () => new Error(m(msg("Invalid sign-in response.")));

function saveSession(session: StoredSession): void {
  t3Platform().setSecureItem(SESSION_KEY, JSON.stringify(session));
  loaded = true;
  signedOut = false;
  stored = session;
  publish({ account: session.account, error: null });
}

function endSession(bySignOut: boolean): void {
  epoch += 1;
  stored = null;
  access = null;
  signedOut = bySignOut;
  if (bySignOut) t3Platform().setSecureItem(SESSION_KEY, SIGNED_OUT);
  else t3Platform().removeSecureItem(SESSION_KEY);
  publish({ account: null, error: null });
}

/** Saves the session a relay response carries and returns its access token. */
async function acceptSession(response: Response, startedAt: number): Promise<string | null> {
  const body = (await response.json()) as {
    readonly account?: SelfHostedAccount;
    readonly refreshToken?: string;
    readonly accessToken?: string;
    readonly expiresAt?: string;
  } | null;
  const expiresAt = Date.parse(body?.expiresAt ?? "");
  if (!body?.account?.id || !body.refreshToken || !body.accessToken || !Number.isFinite(expiresAt))
    throw invalidResponse();
  if (startedAt !== epoch) return null;
  access = { token: body.accessToken, expiresAt };
  saveSession({ account: body.account, refreshToken: body.refreshToken, relayUrl: RELAY_URL });
  return body.accessToken;
}

/** The relay bearer token, refreshed shortly before it expires; `null` when signed out. */
export function readSelfHostedToken(): Promise<string | null> {
  if (refreshing !== null) return refreshing;
  const startedAt = epoch;
  const read = (async () => {
    loadSelfHostedAuth();
    if (stored === null) return null;
    if (stored.fleetKey !== undefined) return stored.fleetKey;
    if (access !== null && access.expiresAt > Date.now() + 60_000) return access.token;
    const response = await request("/auth/refresh", {
      body: { refreshToken: stored.refreshToken },
    });
    if (startedAt !== epoch) return null;
    if (response.status === 401 || response.status === 403) {
      endSession(false);
      return null;
    }
    if (!response.ok)
      throw new Error(m(msg("T3 Connect could not refresh your sign-in. Try again shortly.")));
    return acceptSession(response, startedAt);
  })().finally(() => {
    if (refreshing === read) refreshing = null;
  });
  refreshing = read;
  return read;
}

/** Opens the relay's sign-in page. The browser returns through {@link completeSelfHostedSignIn}. */
export async function signInSelfHosted(): Promise<void> {
  const codeVerifier = Base64Url.encode(new Uint8Array(t3Platform().randomBytes(32)));
  const codeChallenge = Base64Url.encode(
    new Uint8Array(
      t3Platform().digest("SHA-256", toArrayBuffer(new TextEncoder().encode(codeVerifier))),
    ),
  );
  publish({ ...state, error: null });
  const response = await request("/auth/start", {
    body: { redirectUri: REDIRECT_URI, codeChallenge },
  });
  if (!response.ok) throw new Error(m(msg("T3 Connect could not start sign-in.")));
  const body = (await response.json()) as { readonly authorizationUrl?: string } | null;
  const page = URL.parse(body?.authorizationUrl ?? "");
  if (page?.protocol !== "https:") throw invalidResponse();
  // Android may stop the app while the browser is in front, so the verifier is kept on disk.
  const pending: PendingSignIn = { codeVerifier, relayUrl: RELAY_URL };
  t3Platform().setSecureItem(PENDING_KEY, JSON.stringify(pending));
  if (!(await t3Platform().openURL(page.toString())))
    throw new Error(m(msg("Could not open the sign-in page.")));
}

async function exchangeCode(url: string): Promise<void> {
  const pending = parseStored<PendingSignIn>(t3Platform().getSecureItem(PENDING_KEY));
  // A callback this device did not ask for, or one already used.
  if (pending === null) return;
  t3Platform().removeSecureItem(PENDING_KEY);
  const code = URL.parse(url)?.searchParams.get("code");
  if (!code) throw new Error(m(msg("Sign-in was not completed.")));
  const startedAt = ++epoch;
  const response = await request("/auth/exchange", {
    body: { code, codeVerifier: pending.codeVerifier, redirectUri: REDIRECT_URI },
  });
  if (!response.ok) throw new Error(m(msg("T3 Connect could not complete sign-in.")));
  await acceptSession(response, startedAt);
}

/** Finishes a sign-in when `url` is its callback; false for any other link. */
export function completeSelfHostedSignIn(url: string): boolean {
  if (!SELF_HOSTED_AUTH) return false;
  if (url !== REDIRECT_URI && !url.startsWith(`${REDIRECT_URI}?`)) return false;
  void exchangeCode(url).catch((cause: unknown) => {
    publish({
      ...state,
      error:
        cause instanceof Error ? cause.message : m(msg("T3 Connect could not complete sign-in.")),
    });
  });
  return true;
}

/** Ends the session on this device even when the relay cannot be told, and then says so. */
export async function signOutSelfHosted(): Promise<void> {
  const refreshToken = stored?.refreshToken;
  endSession(true);
  if (!refreshToken) return;
  const response = await request("/auth/logout", { body: { refreshToken } }).catch(() => null);
  if (response === null || (!response.ok && response.status !== 401))
    throw new Error(
      m(
        msg(
          "Signed out on this device, but T3 Connect still lists its session. Revoke it from another device.",
        ),
      ),
    );
}

/** Whether this device still needs the fleet key. Signing out by hand keeps it signed out. */
export async function wantsFleetKey(): Promise<boolean> {
  if (!SELF_HOSTED_AUTH) return false;
  loadSelfHostedAuth();
  return !signedOut && stored?.fleetKey === undefined;
}

/** Signs this device in with the fleet key, for good. */
export async function adoptFleetKey(key: string): Promise<void> {
  if (!key.startsWith("t3f_")) throw new Error(m(msg("That is not a T3 Connect fleet key.")));
  const startedAt = epoch;
  const response = await request("/auth/session", { token: key });
  if (!response.ok) throw new Error(m(msg("T3 Connect did not accept the fleet key.")));
  const body = (await response.json()) as { readonly account?: SelfHostedAccount } | null;
  if (!body?.account?.id) throw invalidResponse();
  // Signed in or out meanwhile; the next pass asks again if it still applies.
  if (startedAt !== epoch) return;
  epoch += 1;
  access = null;
  saveSession({ account: body.account, refreshToken: "", fleetKey: key, relayUrl: RELAY_URL });
}

export interface SelfHostedDeviceSession {
  readonly id: string;
  readonly label: string;
  readonly createdAt: string;
}

async function requireToken(): Promise<string> {
  const token = await readSelfHostedToken();
  if (token === null) throw new Error(m(msg("Sign in to manage your devices.")));
  return token;
}

export async function listSelfHostedSessions(): Promise<ReadonlyArray<SelfHostedDeviceSession>> {
  const response = await request("/auth/sessions", { token: await requireToken() });
  if (!response.ok) throw new Error(m(msg("Could not load signed-in devices.")));
  const body = (await response.json()) as {
    readonly sessions?: ReadonlyArray<SelfHostedDeviceSession>;
  } | null;
  if (!Array.isArray(body?.sessions)) throw invalidResponse();
  return body.sessions;
}

export async function revokeSelfHostedSession(id: string): Promise<void> {
  const response = await request(`/auth/sessions/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token: await requireToken(),
  });
  if (!response.ok) throw new Error(m(msg("Could not revoke the device session.")));
}
