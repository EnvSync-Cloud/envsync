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
 */
export function fragmentCallbackUrl(
  appBaseUrl: string,
  input: { code: string; codeVerifier: string; redirectUri: string },
): string {
  const base = appBaseUrl.replace(/\/$/, "");
  const hash = new URLSearchParams({
    code: input.code,
    code_verifier: input.codeVerifier,
    redirect_uri: input.redirectUri,
  });
  return `${base}/auth/callback#${hash.toString()}`;
}

const VERIFIER_KEY = "envsync.pkce.verifier";

/** Social and SSO leave this origin before the code comes back. The verifier is not a token. */
export function rememberCodeVerifier(verifier: string) {
  sessionStorage.setItem(VERIFIER_KEY, verifier);
}

export function takeCodeVerifier(): string {
  const value = sessionStorage.getItem(VERIFIER_KEY) ?? "";
  sessionStorage.removeItem(VERIFIER_KEY);
  return value;
}
