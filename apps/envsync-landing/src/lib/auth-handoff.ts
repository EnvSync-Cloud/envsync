/** Where the app origin finishes PKCE. The code rides in the fragment, never the query. */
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
