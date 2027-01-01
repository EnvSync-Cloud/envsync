/**
 * Where the app origin finishes PKCE. The code rides in the fragment, never the query.
 *
 * The verifier travels in that same fragment. An HttpOnly cookie set from this
 * origin cannot replace it: local sign-in is localhost:8002 → app.localhost:8001,
 * a cross-site pair. Browsers store a cookie on that response only with
 * SameSite=None and Secure, and the local app is HTTP, so the cookie is
 * dropped. A Domain=envsync.cloud cookie cannot span localhost and lvh.me, and
 * in production it would be sent to every subdomain. /auth also sends
 * form-action 'self', which blocks a cross-origin form POST. The fragment is
 * not sent to servers. The callback drops it with replaceState.
 * `state` rides in that fragment too. `/auth/arm` on the app sets the cookie
 * that the callback compares, because this page cannot.
 */
export function fragmentCallbackUrl(
  appBaseUrl: string,
  input: { code: string; codeVerifier: string; redirectUri: string; state?: string },
): string {
  const base = appBaseUrl.replace(/\/$/, "");
  const hash = new URLSearchParams({
    code: input.code,
    code_verifier: input.codeVerifier,
    redirect_uri: input.redirectUri,
  });
  if (input.state) hash.set("state", input.state);
  return `${base}/auth/callback#${hash.toString()}`;
}

/**
 * The dashboard sets an HttpOnly state cookie, then sends the browser to Atrium.
 * A top-level navigation is required: this origin cannot set a cookie on the app.
 */
export function authorizeArmUrl(appBaseUrl: string, loginUrl: string): string {
  const login = new URL(loginUrl);
  const state = login.searchParams.get("state") ?? "";
  if (!state) throw new Error("We couldn't start sign-in. Please try again.");
  const arm = new URL("/auth/arm", appBaseUrl);
  arm.searchParams.set("state", state);
  arm.searchParams.set("next", loginUrl);
  return arm.toString();
}

/** The authorize redirect's state has to be the one this tab stored before it left. */
export function authorizeReturnMatches(input: { verifier: string; state: string; expected: string }): boolean {
  return Boolean(input.verifier && input.state && input.state === input.expected);
}

const VERIFIER_KEY = "envsync.pkce.verifier";
const STATE_KEY = "envsync.pkce.state";

/** Social and SSO leave this origin before the code comes back. The verifier is not a token. */
export function rememberCodeVerifier(verifier: string) {
  sessionStorage.setItem(VERIFIER_KEY, verifier);
}

export function takeCodeVerifier(): string {
  const value = sessionStorage.getItem(VERIFIER_KEY) ?? "";
  sessionStorage.removeItem(VERIFIER_KEY);
  return value;
}

export function rememberOAuthState(state: string) {
  sessionStorage.setItem(STATE_KEY, state);
}

export function takeOAuthState(): string {
  const value = sessionStorage.getItem(STATE_KEY) ?? "";
  sessionStorage.removeItem(STATE_KEY);
  return value;
}
