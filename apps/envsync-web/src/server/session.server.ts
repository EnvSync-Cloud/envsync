import "@tanstack/react-start/server-only";
import {
  deleteCookie,
  getCookie,
  getRequest,
  getRequestHeader,
  setCookie,
  setResponseHeader,
} from "@tanstack/react-start/server";

import { AppError } from "@/lib/app-error";
import { organizationContinueUrl, pkceStateRequired } from "@/lib/auth-callback";
import { canLead } from "@/lib/org-address";

import { createHash } from "node:crypto";

import { applyChanges, cookieChanges, cookieHeader, type Jar } from "./cookies.server";
import { deviceName } from "./device.server";
import { atriumSupportsDpopRotation } from "./atrium-features.server";
import { browserProofPrepared, fetchWithBrowserProof, noteRotatedThumbprint } from "./dpop-attempt.server";
import { serverEnv } from "./env.server";
import type { SigningKey } from "./proof.server";
import { newId } from "./seal.server";
import { sessionAccessToken, tokenStillGood } from "./session-token";
import { sealedStore } from "./store.server";

const SESSION_SECONDS = 7 * 24 * 60 * 60;
const LOGIN_SECONDS = 10 * 60;

export type Session = {
  /** Missing for company sign-in, where the API signs its own cookie instead. */
  key?: SigningKey;
  accessToken?: string;
  jar: Jar;
  /** The organization the last signed call left this session in. */
  orgSlug?: string;
};
type Login = { state: string; jar: Jar };

const sessions = sealedStore<Session>("session");
const logins = sealedStore<Login>("login");

const reads = new WeakMap<object, Map<string, Promise<unknown>>>();
let requestOverride: Request | null | undefined;

/** Tests name the request a read belongs to. Unset uses the Start request. */
export function useSessionRequestForTests(request?: Request | null) {
  requestOverride = request;
}

function sessionRequest(): object | null {
  if (requestOverride !== undefined) return requestOverride;
  try {
    return getRequest();
  } catch {
    return null;
  }
}

/**
 * Parallel reads in one request share one lookup. The promise is reachable only from that
 * request, so the next request cannot await I/O the previous one started.
 * A settled read is dropped, so a later write in the same request is visible.
 */
export function oncePerRequest<T>(scope: object | null, key: string, load: () => Promise<T>): Promise<T> {
  if (!scope) return load();
  let inflight = reads.get(scope);
  if (!inflight) {
    inflight = new Map();
    reads.set(scope, inflight);
  }
  const bucket = inflight;
  const known = bucket.get(key) as Promise<T> | undefined;
  if (known) return known;
  const pending = load().finally(() => {
    if (bucket.get(key) === pending) bucket.delete(key);
  });
  bucket.set(key, pending);
  return pending;
}

function cookie(name: string) {
  const secure = serverEnv().appUrl.startsWith("https://");
  return {
    // Browsers accept this prefix only from a secure page, and then no subdomain can set it.
    name: secure ? `__Host-${name}` : name,
    options: { httpOnly: true, secure, sameSite: "lax" as const, path: "/" },
  };
}

const sessionCookie = () => cookie("envsync_session");
const loginCookie = () => cookie("envsync_login");

export const sessionId = () => getCookie(sessionCookie().name);

export function readHostToken(name: "access_token" | "refresh_token") {
  return getCookie(`__Host-${name}`) || getCookie(name) || "";
}

function writeHostToken(name: "access_token" | "refresh_token", value: string, maxAge: number) {
  const secure = serverEnv().appUrl.startsWith("https://");
  setCookie(secure ? `__Host-${name}` : name, value, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge,
  });
}

function clearHostToken(name: "access_token" | "refresh_token") {
  const secure = serverEnv().appUrl.startsWith("https://");
  const options = { httpOnly: true, secure, sameSite: "lax" as const, path: "/", maxAge: 0 };
  deleteCookie(secure ? `__Host-${name}` : name, options);
  deleteCookie(name, options);
}

export async function openSession(session: Session) {
  // Always a new ID, so one planted before sign-in is worth nothing after it.
  const previous = sessionId();
  if (previous) await sessions.remove(previous);
  const id = newId();
  await sessions.write(id, session, SESSION_SECONDS);
  const { name, options } = sessionCookie();
  setCookie(name, id, { ...options, maxAge: SESSION_SECONDS });
}

export async function closeSession(id = sessionId()) {
  if (id) await sessions.remove(id);
  const { name, options } = sessionCookie();
  deleteCookie(name, { ...options, maxAge: 0 });
  clearHostToken("access_token");
  clearHostToken("refresh_token");
}

/** Who is asking, for the API's own rate limits and device list. */
export function visitorHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const name of ["user-agent", "x-forwarded-for", "cf-connecting-ip"]) {
    const value = getRequestHeader(name as "user-agent");
    if (value) headers[name] = value;
  }
  return headers;
}

export class SessionEnded extends AppError {
  constructor() {
    super("Your session ended. Sign in again.", 401, "AUTH_RELOGIN_REQUIRED");
  }
}

function confirmationJkt(token: string): string {
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as {
      cnf?: { jkt?: unknown };
    };
    return typeof claims.cnf?.jkt === "string" ? claims.cnf.jkt : "";
  } catch {
    return "";
  }
}

async function renew(refreshToken: string): Promise<boolean> {
  const { apiInternalUrl, authUrl } = serverEnv();
  // rc.30 does not advertise password_code_endpoint. Skip DPoP-Bind so silent
  // refresh stays a single proof signed by the key already in IndexedDB.
  const rotate = await atriumSupportsDpopRotation();
  const response = await fetchWithBrowserProof(`${apiInternalUrl}/api/access/web/refresh`, {
    method: "POST",
    headers: {
      ...visitorHeaders(),
      "Content-Type": "application/json",
      Cookie: `refresh_token=${refreshToken}`,
    },
    body: JSON.stringify({ device_label: deviceName(getRequestHeader("user-agent")) }),
    htu: `${authUrl}/oauth/token`,
    rotateDpop: rotate,
  });
  if (response.status === 401) return false;
  const body = (await response.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    refresh_expires_in?: number;
  } | null;
  if (!response.ok || !body?.access_token) {
    throw new AppError("EnvSync isn't answering. Try again in a moment.", 503, "API_UNAVAILABLE");
  }
  if (rotate) {
    const jkt = confirmationJkt(body.access_token);
    if (jkt) {
      noteRotatedThumbprint(jkt);
      setResponseHeader("x-envsync-dpop-jkt", jkt);
    }
  }
  writeHostToken("access_token", body.access_token, Math.max(body.expires_in ?? 900, 60));
  const jar = applyChanges({}, cookieChanges(response.headers.getSetCookie()));
  const rotated = jar.refresh_token || body.refresh_token;
  if (rotated) {
    writeHostToken("refresh_token", rotated, Math.max(body.refresh_expires_in ?? 7 * 24 * 60 * 60, 60));
  }
  return true;
}

/** The session with a token that still works, or null when the person has to sign in again. */
export function currentSession(id: string): Promise<Session | null> {
  return oncePerRequest(sessionRequest(), id, () => readCurrentSession(id));
}

async function readCurrentSession(id: string): Promise<Session | null> {
  const session = await sessions.read(id);
  if (!session) return null;
  // Company sign-in leaves the API token in the jar. Ignoring it looked like a dead session,
  // and the next call cleared the cookie and sent the browser back to the sign-in card.
  const access = sessionAccessToken(session, readHostToken("access_token"));
  if (tokenStillGood(access)) return session;
  const refresh = readHostToken("refresh_token") || session.jar.refresh_token || "";
  if (!refresh) return null;
  const ok = await renew(refresh);
  return ok ? session : null;
}

/** Changes the sealed session, or leaves it when `change` returns null. */
async function changeSession(change: (session: Session) => Session | null) {
  const id = sessionId();
  if (!id) return;
  await sessions.locked(id, async () => {
    const latest = await sessions.read(id);
    if (!latest) return;
    const next = change(latest);
    if (!next) return;
    await sessions.replace(id, next, SESSION_SECONDS);
  });
}

/** Remembers which organization a signed call left the session in. No API call. */
export function rememberOrganization(slug: string) {
  if (!canLead(slug)) return;
  return changeSession((session) => (session.orgSlug === slug ? null : { ...session, orgSlug: slug }));
}

/** The organization a signed call already established, when this request has a session. */
export async function rememberedOrganization(): Promise<string | null> {
  const id = sessionId();
  if (!id) return null;
  const slug = (await sessions.read(id))?.orgSlug;
  return slug && canLead(slug) ? slug : null;
}

/** Keeps what the API changed in its cookies, such as the organization someone switched to. */
export async function keepCookies(id: string, lines: string[]) {
  if (lines.length === 0) return;
  await sessions.locked(id, async () => {
    const latest = await sessions.read(id);
    if (!latest) return;
    const jar = applyChanges(latest.jar, cookieChanges(lines));
    await sessions.replace(id, { ...latest, jar }, SESSION_SECONDS);
  });
}

type LoginStart = { email?: string; passkey?: boolean };

/** The address of the sign-in page, already as far along as we can take it. */
export async function startLogin({ email, passkey }: LoginStart = {}): Promise<string> {
  const response = await fetch(`${serverEnv().apiInternalUrl}/api/access/web`, {
    headers: visitorHeaders(),
  });
  const body = (await response.json().catch(() => null)) as { loginUrl?: string } | null;
  const state = body?.loginUrl && new URL(body.loginUrl).searchParams.get("state");
  if (!response.ok || !body?.loginUrl || !state) {
    throw new AppError("Sign-in isn't available right now. Try again in a moment.", 503);
  }
  const id = newId();
  const jar = applyChanges({}, cookieChanges(response.headers.getSetCookie()));
  await logins.write(id, { state, jar }, LOGIN_SECONDS);
  const { name, options } = loginCookie();
  setCookie(name, id, { ...options, maxAge: LOGIN_SECONDS });
  const page = new URL(body.loginUrl);
  if (email) page.searchParams.set("login_hint", email);
  if (passkey) page.searchParams.set("passkey", "1");
  return page.toString();
}

export type CodeCompletion =
  | { kind: "session"; accessTokenHash: string }
  | { kind: "no_organization"; continueAt: string };

const STATE_MISMATCH = "This sign-in link has expired. Start again.";

function loginCookieId(): string | null {
  return getCookie(loginCookie().name) || null;
}

/** Reads the sign-in record without burning it. A DPoP challenge still needs the cookie. */
async function readLoginRecord(): Promise<{ id: string; login: Login } | null> {
  const id = loginCookieId();
  if (!id) return null;
  const login = await logins.read(id);
  return login ? { id, login } : null;
}

async function consumeLoginRecord(): Promise<Login | null> {
  const { name, options } = loginCookie();
  const id = getCookie(name);
  deleteCookie(name, options);
  return id ? logins.take(id) : null;
}

async function discardLoginRecord(): Promise<void> {
  const { name, options } = loginCookie();
  const id = getCookie(name);
  deleteCookie(name, options);
  if (id) await logins.remove(id);
}

function isProofChallenge(error: unknown): boolean {
  return error instanceof AppError && error.code === "DPOP_CHALLENGE";
}

/**
 * The first call of a server function arrives with no proof. Burning the login
 * record before that challenge makes the browser's retry `LOGIN_STATE_INVALID`.
 * A call that already carries the proof takes the record before the exchange,
 * so the state stays single-use. `finishLogin` and the landing PKCE callback
 * both go through here.
 */
async function exchangeWithLoginState(
  state: string,
  requirePresentState: boolean,
  run: (login: Login) => ReturnType<typeof openFrom>,
): Promise<CodeCompletion> {
  const peeked = await readLoginRecord();
  if (!peeked || peeked.login.state !== state || (requirePresentState && !state)) {
    await discardLoginRecord();
    throw new AppError(STATE_MISMATCH, 400, "LOGIN_STATE_INVALID");
  }

  const htu = `${serverEnv().authUrl}/oauth/token`;
  if (!browserProofPrepared("POST", htu)) {
    try {
      const done = await completeCodeExchange(() => run(peeked.login));
      await discardLoginRecord();
      return done;
    } catch (error) {
      if (isProofChallenge(error)) throw error;
      await discardLoginRecord();
      throw error;
    }
  }

  const login = await consumeLoginRecord();
  if (!login || login.state !== state) {
    throw new AppError(STATE_MISMATCH, 400, "LOGIN_STATE_INVALID");
  }
  return completeCodeExchange(() => run(login));
}

/** Remembers the OAuth state for the authorize hop that is about to start. The jar stays empty. */
export async function armAuthorize(state: string) {
  const id = newId();
  await logins.write(id, { state, jar: {} }, LOGIN_SECONDS);
  const { name, options } = loginCookie();
  setCookie(name, id, { ...options, maxAge: LOGIN_SECONDS });
}

async function completeCodeExchange(
  run: () => ReturnType<typeof openFrom>,
): Promise<CodeCompletion> {
  try {
    const done = await run();
    return { kind: "session", accessTokenHash: done.accessTokenHash };
  } catch (error) {
    if (error instanceof AppError && error.code === "NO_ORGANIZATION") {
      return { kind: "no_organization", continueAt: organizationContinueUrl(process.env.LANDING_PAGE_URL) };
    }
    throw error;
  }
}

export async function finishLogin(code: string, state: string): Promise<CodeCompletion> {
  return exchangeWithLoginState(state, false, (login) =>
    openFrom("/api/access/web/exchange", {
      headers: { Cookie: cookieHeader(login.jar) },
      body: { code, state },
    }),
  );
}

/** Signs in with the one-time code from the end of onboarding. */
export const openOnboardedSession = (id: string, nonce: string) =>
  openFrom(`/api/onboard/sessions/${encodeURIComponent(id)}/web-session`, {
    headers: { "X-EnvSync-Onboard-Nonce": nonce },
    body: {},
  });

/** Trades a one-time code for cookies. The browser signed the DPoP proof. This process does not. */
async function openFrom(path: string, { headers, body }: { headers: Record<string, string>; body: object }) {
  const { apiInternalUrl, authUrl } = serverEnv();
  const payload = JSON.stringify({ ...body, device_label: deviceName(getRequestHeader("user-agent")) });
  const response = await fetchWithBrowserProof(`${apiInternalUrl}${path}`, {
    method: "POST",
    headers: {
      ...visitorHeaders(),
      ...headers,
      "Content-Type": "application/json",
    },
    body: payload,
    htu: `${authUrl}/oauth/token`,
  });
  const answer = (await response.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    refresh_expires_in?: number;
    error?: string;
    code?: string;
  } | null;
  if (!response.ok || !answer?.access_token) {
    throw new AppError(answer?.error || "Sign-in didn't finish.", response.status, answer?.code);
  }
  writeHostToken("access_token", answer.access_token, Math.max(answer.expires_in ?? 900, 60));
  const jar = applyChanges({}, cookieChanges(response.headers.getSetCookie()));
  const refresh = jar.refresh_token || answer.refresh_token;
  if (refresh) {
    writeHostToken("refresh_token", refresh, Math.max(answer.refresh_expires_in ?? 7 * 24 * 60 * 60, 60));
  }
  delete jar.access_token;
  delete jar.refresh_token;
  await openSession({ jar });
  return {
    expiresIn: answer.expires_in ?? 900,
    accessTokenHash: createHash("sha256").update(answer.access_token).digest("base64url"),
  };
}

export async function completePkceLogin(
  code: string,
  codeVerifier: string,
  redirectUri: string,
  state = "",
): Promise<CodeCompletion> {
  const exchange = () =>
    openFrom("/api/access/web/exchange", {
      headers: {},
      body: { code, code_verifier: codeVerifier, redirect_uri: redirectUri },
    });
  if (!pkceStateRequired(redirectUri)) return completeCodeExchange(exchange);
  return exchangeWithLoginState(state, true, () => exchange());
}
