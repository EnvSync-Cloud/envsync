import { webLoginApi } from "@/lib/api";
import { runtimeConfig } from "@/lib/runtime-config";

const SSO_START_ERROR = "We couldn't start SSO for that organization.";

export class AuthApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code = "", status = 0) {
    super(message);
    this.name = "AuthApiError";
    this.code = code;
    this.status = status;
  }
}

export function isSafeHttpRedirectUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/** Start SSO for an organization slug and return the IdP redirect URL. */
export async function requestSsoRedirectUrl(orgSlug: string): Promise<string> {
  const response = await fetch(
    `${runtimeConfig.apiBaseUrl.replace(/\/$/, "")}/api/saml/sso/${encodeURIComponent(orgSlug)}`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    },
  );
  const body = (await response.json().catch(() => null)) as { redirect_url?: string } | null;
  if (!response.ok || !body?.redirect_url || !isSafeHttpRedirectUrl(body.redirect_url)) {
    throw new Error(SSO_START_ERROR);
  }
  return body.redirect_url;
}

export { SSO_START_ERROR };

/**
 * Returning-user handoff. The credentialed client lets the browser store
 * `envsync_login_state` before it follows `loginUrl` to the dashboard callback.
 *
 * `socialPin` is the opaque id returned to this tab by `selectSocialTenant`.
 * It is sent only on that tab's request. Omit it for sign-in that did not
 * go through the organization chooser.
 */
export async function createWebLogin(
  socialPin?: string,
  pkce?: { codeChallenge: string; redirectUri: string },
): Promise<string> {
  const query: Record<string, string> = {};
  if (socialPin) query.social_pin = socialPin;
  if (pkce) {
    query.code_challenge = pkce.codeChallenge;
    query.redirect_uri = pkce.redirectUri;
  }
  const response = await webLoginApi.request.request<{ loginUrl?: string }>({
    method: "GET",
    url: "/api/access/web",
    query: Object.keys(query).length ? query : undefined,
  });
  const loginUrl = response.loginUrl;
  if (!loginUrl || !isSafeHttpRedirectUrl(loginUrl)) {
    throw new Error("We couldn't start sign-in. Please try again.");
  }
  return loginUrl;
}

export interface PasswordCodeResponse {
  code: string;
  redirect_uri: string;
}

/**
 * Ask for a reset email. A 200 does not mean the mailbox exists.
 * The page then shows the same confirmation for every accepted address.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  await postPasswordReset("/api/access/password/forgot", { email });
}

/** Set a new password with the token from the reset email. */
export async function submitPasswordReset(input: { token: string; password: string }): Promise<void> {
  await postPasswordReset("/api/access/password/reset", {
    token: input.token,
    password: input.password,
  });
}

async function postPasswordReset(path: string, body: Record<string, string>): Promise<void> {
  const base = runtimeConfig.apiBaseUrl.replace(/\/$/, "");
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.ok) return;
  const payload = (await response.json().catch(() => null)) as { error?: string } | null;
  const message = payload?.error?.trim() || "";
  if (!message || /not found|does not exist|no account|unknown user/i.test(message)) {
    throw new Error(
      path.endsWith("/reset")
        ? "We couldn't update the password. Try again."
        : "We couldn't send a reset email. Try again.",
    );
  }
  throw new Error(message);
}

/**
 * Email and password stay on this page. The answer is an authorization code only.
 * Access and refresh tokens are ignored if a server mistakenly sends them.
 */
export async function submitPasswordSignIn(input: {
  email: string;
  password: string;
  codeChallenge: string;
}): Promise<PasswordCodeResponse> {
  const base = runtimeConfig.apiBaseUrl.replace(/\/$/, "");
  const response = await fetch(`${base}/api/access/web/password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: input.email,
      password: input.password,
      code_challenge: input.codeChallenge,
      code_challenge_method: "S256",
    }),
  });
  const body = (await response.json().catch(() => null)) as {
    code?: string;
    redirect_uri?: string;
    access_token?: string;
    refresh_token?: string;
    error?: string;
  } | null;
  if (body?.access_token || body?.refresh_token) {
    throw new Error("Sign-in returned credentials this page must not hold.");
  }
  if (!response.ok || !body?.code) {
    throw new AuthApiError(body?.error || "Email or password is incorrect.", body?.code ?? "", response.status);
  }
  return { code: body.code, redirect_uri: body.redirect_uri || "" };
}

export interface DeviceScopeChoice {
  name: string;
  label: string;
  description: string;
  optional: boolean;
}

export interface DeviceLookupResult {
  user_code: string;
  client_name: string;
  scopes: DeviceScopeChoice[];
  status: "pending";
  expires_at: string;
  account: { email: string };
  csrf_token: string;
}

export interface DeviceDecisionResult {
  status: "approved" | "denied";
  user_code: string;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** Browser proof for Atrium's token endpoint. The API only forwards it. */
async function mintDeviceDpopProof(): Promise<string> {
  const key = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const jwk = await crypto.subtle.exportKey("jwk", key.publicKey);
  const header = bytesToBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        alg: "ES256",
        typ: "dpop+jwt",
        jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y },
      }),
    ),
  );
  const endpoint = `${runtimeConfig.authBaseUrl.replace(/\/$/, "")}/oauth/token`;
  const payload = bytesToBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        htm: "POST",
        htu: endpoint,
        iat: Math.floor(Date.now() / 1000),
        jti: crypto.randomUUID(),
      }),
    ),
  );
  const unsigned = `${header}.${payload}`;
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key.privateKey,
    new TextEncoder().encode(unsigned),
  );
  return `${unsigned}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

async function postDevice<T>(
  path: string,
  body: Record<string, unknown>,
  csrfToken = "",
  dpopProof = "",
): Promise<T> {
  const base = runtimeConfig.apiBaseUrl.replace(/\/$/, "");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (csrfToken) headers["X-CSRF-Token"] = csrfToken;
  if (dpopProof) headers.DPoP = dpopProof;
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    credentials: "include",
    headers,
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => null)) as { error?: string; code?: string } | T | null;
  if (!response.ok || !payload || typeof payload !== "object") {
    const record = payload && typeof payload === "object" ? (payload as { error?: string; code?: string }) : null;
    throw new AuthApiError(
      record?.error || "We couldn't finish that. Try again.",
      record?.code ?? "",
      response.status,
    );
  }
  const record = payload as { access_token?: string; refresh_token?: string; device_code?: string };
  if (record.access_token || record.refresh_token || record.device_code) {
    throw new AuthApiError("Sign-in returned credentials this page must not hold.", "DEVICE_SECRET", response.status);
  }
  return payload as T;
}

/** Read the pending grant after a completed login. Does not approve it. */
export async function lookupDeviceAuthorization(input: {
  userCode: string;
  code?: string;
  codeVerifier?: string;
  redirectUri?: string;
  csrfToken?: string;
}): Promise<DeviceLookupResult> {
  const dpopProof = input.code ? await mintDeviceDpopProof() : "";
  return postDevice<DeviceLookupResult>(
    "/api/auth/device/lookup",
    {
      user_code: input.userCode,
      ...(input.code
        ? {
            code: input.code,
            code_verifier: input.codeVerifier ?? "",
            redirect_uri: input.redirectUri ?? "",
          }
        : {}),
    },
    input.csrfToken,
    dpopProof,
  );
}

/** Approve or deny. The server decides who the user is. */
export function decideDeviceAuthorization(input: {
  userCode: string;
  decision: "approve" | "deny";
  csrfToken: string;
  optionalScopes?: string[];
}): Promise<DeviceDecisionResult> {
  return postDevice<DeviceDecisionResult>(
    "/api/auth/device/decision",
    {
      user_code: input.userCode,
      decision: input.decision,
      ...(input.decision === "approve" ? { optional_scopes: input.optionalScopes ?? [] } : {}),
    },
    input.csrfToken,
  );
}

export type SocialProviderId = "github" | "google";

/** Copy for an Atrium social ticket that did not become a session. */
export function socialContinueError(errorCode: string | undefined): string {
  switch (errorCode) {
    case "email_in_use":
      return "That email already has an EnvSync account. Sign in with your existing password or SSO.";
    case "social_registration_disabled":
      return "New accounts from this provider aren't allowed. Sign in with your existing EnvSync credentials.";
    case "email_missing":
      return "Your provider didn't return a verified email. Try email + code instead.";
    case "provider_not_found":
      return "That sign-in method isn't enabled yet. Try email + code or another provider.";
    case "provider_unavailable":
      return "That sign-in method isn't available right now. Try again in a moment.";
    case "account_disabled":
      return "This account is disabled. Sign in another way, or contact an administrator.";
    case "social_cancelled":
      return "You cancelled sign-in. You can try again.";
    case "provider_rejected":
      return "The sign-in provider didn't complete that request. You can try again.";
    case "invalid_state":
      return "That sign-in link expired. You can try again.";
    case "social_return_failed":
      return "Sign-in didn't finish. You can try again.";
    default:
      return "Social sign-in failed. Try again, or use email + code.";
  }
}

const SOCIAL_QUERY_ERRORS = new Set([
  "social_cancelled",
  "provider_rejected",
  "invalid_state",
  "social_return_failed",
  "provider_not_found",
  "provider_unavailable",
  "account_disabled",
  "email_in_use",
  "email_missing",
  "social_registration_disabled",
]);

/**
 * Copy for a social failure that arrived on the `/auth` query string.
 * Ticket issuance can fail closed and redirect here with
 * `error=social_return_failed` and no ticket. `access_denied` is the
 * provider's own cancel. Anything else returns "" so the OAuth handoff can
 * keep its own sentence.
 */
export function messageForAuthQueryError(errorCode: string | null | undefined): string {
  const code = errorCode?.trim() ?? "";
  if (!code) return "";
  if (code === "access_denied") return socialContinueError("social_cancelled");
  if (!SOCIAL_QUERY_ERRORS.has(code)) return "";
  return socialContinueError(code);
}

/** Exact page Atrium may send the browser back to. No query and no fragment. */
export function socialReturnTo(origin: string): string {
  return `${origin.replace(/\/$/, "")}/auth`;
}

const SOCIAL_CONTEXT_KEY = "envsync.social.context";

export interface SocialReturnContext {
  invite: string;
  sid: string;
  email: string;
}

export const EMPTY_SOCIAL_CONTEXT: SocialReturnContext = { invite: "", sid: "", email: "" };

interface SocialContextStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function cleanContextField(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Remember invite, sid, and email across the social redirect. The return URL
 * is only `origin/auth`, so the query string cannot carry them. Passwords and
 * tokens are never written, even if a caller puts them on the object.
 */
export function rememberSocialReturnContext(
  store: SocialContextStore | null,
  context: SocialReturnContext,
): void {
  if (!store) return;
  try {
    const payload = {
      invite: cleanContextField(context.invite),
      sid: cleanContextField(context.sid),
      email: cleanContextField(context.email),
    };
    if (!payload.invite && !payload.sid && !payload.email) {
      store.removeItem(SOCIAL_CONTEXT_KEY);
      return;
    }
    store.setItem(SOCIAL_CONTEXT_KEY, JSON.stringify(payload));
  } catch {
    // Private mode and quota failures leave the redirect to proceed.
  }
}

export function readSocialReturnContext(store: SocialContextStore | null): SocialReturnContext {
  if (!store) return { ...EMPTY_SOCIAL_CONTEXT };
  let raw: string | null;
  try {
    raw = store.getItem(SOCIAL_CONTEXT_KEY);
  } catch {
    return { ...EMPTY_SOCIAL_CONTEXT };
  }
  if (!raw) return { ...EMPTY_SOCIAL_CONTEXT };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ...EMPTY_SOCIAL_CONTEXT };
    const record = parsed as Record<string, unknown>;
    return {
      invite: cleanContextField(record.invite),
      sid: cleanContextField(record.sid),
      email: cleanContextField(record.email),
    };
  } catch {
    return { ...EMPTY_SOCIAL_CONTEXT };
  }
}

export function clearSocialReturnContext(store: SocialContextStore | null): void {
  if (!store) return;
  try {
    store.removeItem(SOCIAL_CONTEXT_KEY);
  } catch {
    // Already gone, or the store is blocked.
  }
}

const socialContextCache = new WeakMap<object, SocialReturnContext>();

/**
 * Read the return context once and drop it. A second call with the same store
 * returns the first result so a strict-mode remount does not see an empty bag.
 */
export function consumeSocialReturnContext(store: SocialContextStore | null): SocialReturnContext {
  if (!store) return { ...EMPTY_SOCIAL_CONTEXT };
  const cached = socialContextCache.get(store);
  if (cached) return cached;
  const value = readSocialReturnContext(store);
  clearSocialReturnContext(store);
  socialContextCache.set(store, value);
  return value;
}

const FAILED_AUTH_PARAMS = ["ticket", "error", "error_description"] as const;

/** Drop a used social ticket and a provider error from the address bar. */
export function stripFailedAuthParams(href: string): string {
  const url = new URL(href);
  for (const key of FAILED_AUTH_PARAMS) url.searchParams.delete(key);
  const query = url.searchParams.toString();
  return `${url.pathname}${query ? `?${query}` : ""}${url.hash}`;
}

interface PageShowTarget {
  addEventListener(type: "pageshow", handler: (event: Event) => void): void;
  removeEventListener(type: "pageshow", handler: (event: Event) => void): void;
}

/**
 * Browser Back can restore `/auth` from the back-forward cache while social
 * sign-in is still on the spinner. `pageshow` with `persisted` is that case.
 * The returned function removes the listener.
 */
export function bindSocialPageShow(target: PageShowTarget, onBack: () => void): () => void {
  const handler = (event: Event) => {
    if (!(event as PageTransitionEvent).persisted) return;
    onBack();
  };
  target.addEventListener("pageshow", handler);
  return () => target.removeEventListener("pageshow", handler);
}

/**
 * Build the URL that opens an Atrium headless social sign-in. Atrium validates
 * `envsync_return_to` against its allowlist and will refuse an unknown origin,
 * so the back-end deploy must list the landing /auth URL in
 * `social.return_allowlist`. The provider PKCE verifier stays server-side on
 * Atrium — the landing never holds a client secret.
 */
export function socialLoginUrl(provider: SocialProviderId, returnTo: string): string {
  const base = runtimeConfig.authBaseUrl.replace(/\/$/, "");
  const url = new URL(`${base}/login/social/${provider}`);
  url.searchParams.set("envsync_return_to", returnTo);
  return url.toString();
}

export interface SocialMembership {
  user_id: string;
  org_id: string;
  org_name: string;
  org_slug: string;
  role_id: string;
  role_name: string;
  is_admin: boolean;
  is_master: boolean;
}

export type SocialContinueStatus = "error" | "onboard" | "login" | "choose";

export interface SocialContinueResponse {
  status: SocialContinueStatus;
  provider?: string;
  user_id?: string;
  email?: string;
  email_verified?: boolean;
  given_name?: string;
  family_name?: string;
  error_code?: string;
  memberships?: SocialMembership[];
  continue_token?: string;
}

/**
 * Trade the opaque Atrium social ticket for a combined EnvSync payload: the
 * verified profile fields plus the tenant resolution the landing card drives
 * on (0 → onboard, 1 → login, many → chooser). Atrium's exchange runs server-
 * side inside EnvSync so the ticket is only ever handled by code we control.
 */
export async function continueSocialSignIn(ticket: string): Promise<SocialContinueResponse> {
  const base = runtimeConfig.apiBaseUrl.replace(/\/$/, "");
  const response = await fetch(`${base}/api/auth/social/continue`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ticket }),
  });
  const body = (await response.json().catch(() => null)) as SocialContinueResponse | null;
  if (!response.ok || !body) {
    throw new Error("This sign-in link is invalid or has expired. Try again.");
  }
  return body;
}

/** First-org provisioning for a verified social subject with zero memberships. */
export async function onboardSocialOrganization(
  continueToken: string,
  organizationName: string,
  fullName: string,
): Promise<void> {
  const base = runtimeConfig.apiBaseUrl.replace(/\/$/, "");
  const response = await fetch(`${base}/api/auth/social/onboard`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      continue_token: continueToken,
      organization_name: organizationName,
      full_name: fullName,
    }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || "We couldn't create your organization. Try again.");
  }
}

/**
 * Pin a chosen membership before the authorize hop. The opaque pin id comes
 * back in the JSON body and stays in this tab's memory. The next
 * `createWebLogin(pin)` sends it on that request. A shared cookie is not
 * used, so another tab's select cannot replace this choice.
 */
export async function selectSocialTenant(
  continueToken: string,
  userId: string,
): Promise<string> {
  const base = runtimeConfig.apiBaseUrl.replace(/\/$/, "");
  const response = await fetch(`${base}/api/auth/social/select`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ continue_token: continueToken, user_id: userId }),
  });
  const body = (await response.json().catch(() => null)) as {
    pin?: string;
    error?: string;
  } | null;
  if (!response.ok || !body?.pin) {
    throw new Error(body?.error || "We couldn't select that organization. Try again.");
  }
  return body.pin;
}
