import "@tanstack/react-start/server-only";
import { deleteCookie, getCookie, getRequestHeader, setCookie } from "@tanstack/react-start/server";

import { AppError } from "@/lib/app-error";

import { applyChanges, cookieChanges, cookieHeader, type Jar } from "./cookies.server";
import { deviceName } from "./device.server";
import { serverEnv } from "./env.server";
import { newSigningKey, signProof, type SigningKey } from "./proof.server";
import { newId } from "./seal.server";
import { sealedStore } from "./store.server";

const SESSION_SECONDS = 7 * 24 * 60 * 60;
const LOGIN_SECONDS = 10 * 60;
/** A token this close to its end may run out before the API reads it. */
const TOKEN_MARGIN_MS = 30_000;

export type Session = {
  /** Missing for company sign-in, where the API signs its own cookie instead. */
  key?: SigningKey;
  accessToken?: string;
  jar: Jar;
};
type Login = { state: string; jar: Jar };

const sessions = sealedStore<Session>("session");
const logins = sealedStore<Login>("login");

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
  deleteCookie(name, options);
}

function expiresAt(token: string) {
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    return typeof claims.exp === "number" ? claims.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

const fresh = (session: Session) =>
  !session.key ||
  (session.accessToken !== undefined &&
    expiresAt(session.accessToken) > Date.now() + TOKEN_MARGIN_MS);

export const tokenProof = (key: SigningKey) =>
  signProof({ key, method: "POST", url: `${serverEnv().authUrl}/oauth/token` });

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

async function renew(session: Session & { key: SigningKey }): Promise<Session | null> {
  const response = await fetch(`${serverEnv().apiInternalUrl}/api/access/web/refresh`, {
    method: "POST",
    headers: {
      ...visitorHeaders(),
      "Content-Type": "application/json",
      Cookie: cookieHeader(session.jar),
      DPoP: tokenProof(session.key),
    },
    body: JSON.stringify({ device_label: deviceName(getRequestHeader("user-agent")) }),
  });
  if (response.status === 401) return null;
  const body = (await response.json().catch(() => null)) as { access_token?: string } | null;
  // Anything else is the API having trouble, which must not sign anyone out.
  if (!response.ok || !body?.access_token) {
    throw new AppError("EnvSync isn't answering. Try again in a moment.", 503, "API_UNAVAILABLE");
  }
  return {
    ...session,
    accessToken: body.access_token,
    jar: applyChanges(session.jar, cookieChanges(response.headers.getSetCookie())),
  };
}

/** The session with a token that still works, or null when the person has to sign in again. */
export async function currentSession(id: string): Promise<Session | null> {
  const session = await sessions.read(id);
  if (!session || fresh(session)) return session;
  // A refresh token works once. Whoever waits here finds the new one already saved.
  return sessions.locked(id, async () => {
    const latest = await sessions.read(id);
    if (!latest?.key || fresh(latest)) return latest;
    const next = await renew({ ...latest, key: latest.key });
    if (next) await sessions.replace(id, next, SESSION_SECONDS);
    else await sessions.remove(id);
    return next;
  });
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

export async function finishLogin(code: string, state: string) {
  const { name, options } = loginCookie();
  const id = getCookie(name);
  deleteCookie(name, options);
  const login = id ? await logins.take(id) : null;
  if (!login || login.state !== state) {
    throw new AppError("This sign-in link has expired. Start again.", 400, "LOGIN_STATE_INVALID");
  }
  await openFrom("/api/access/web/exchange", {
    headers: { Cookie: cookieHeader(login.jar) },
    body: { code, state },
  });
}

/** Signs in with the one-time code from the end of onboarding. */
export const openOnboardedSession = (id: string, nonce: string) =>
  openFrom(`/api/onboard/sessions/${encodeURIComponent(id)}/web-session`, {
    headers: { "X-EnvSync-Onboard-Nonce": nonce },
    body: {},
  });

/** Trades a one-time code for tokens tied to a new key, and opens a session with them. */
async function openFrom(path: string, { headers, body }: { headers: Record<string, string>; body: object }) {
  const key = newSigningKey();
  const response = await fetch(`${serverEnv().apiInternalUrl}${path}`, {
    method: "POST",
    headers: {
      ...visitorHeaders(),
      ...headers,
      "Content-Type": "application/json",
      DPoP: tokenProof(key),
    },
    body: JSON.stringify({ ...body, device_label: deviceName(getRequestHeader("user-agent")) }),
  });
  const answer = (await response.json().catch(() => null)) as {
    access_token?: string;
    error?: string;
    code?: string;
  } | null;
  if (!response.ok || !answer?.access_token) {
    throw new AppError(answer?.error || "Sign-in didn't finish.", response.status, answer?.code);
  }
  await openSession({
    key,
    accessToken: answer.access_token,
    jar: applyChanges({}, cookieChanges(response.headers.getSetCookie())),
  });
}
