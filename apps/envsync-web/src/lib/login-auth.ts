export const SSO_START_ERROR = "We couldn't start SSO for that organization.";
export const SSO_SLUG_KEY = "envsync_sso_slug";
export const LOGIN_METHOD_KEY = "envsync_login_method";

export type LoginMethod = "envsync" | "sso";

export function rememberLoginMethod(method: LoginMethod) {
  try {
    sessionStorage.setItem(LOGIN_METHOD_KEY, method);
  } catch {
    // Ignore quota / private-mode failures.
  }
}

export function readLoginMethod(): LoginMethod | "unknown" {
  try {
    const value = sessionStorage.getItem(LOGIN_METHOD_KEY);
    return value === "envsync" || value === "sso" ? value : "unknown";
  } catch {
    return "unknown";
  }
}

export function isPublicAuthPath(pathname: string) {
  return (
    pathname === "/login" ||
    pathname === "/setup" ||
    pathname === "/auth/callback" ||
    pathname === "/onboard/complete" ||
    pathname.startsWith("/onboarding/accept-user-invite")
  );
}

export function loginRedirectHref(pathname: string, options: {
  accessToken: string | null;
  errorCode?: string;
}) {
  if (isPublicAuthPath(pathname)) return null;
  if (options.errorCode === "DPOP_REVOKED") return "/login";
  if (options.accessToken) return null;
  return "/login";
}

export function withPasskeyLogin(loginUrl: string): string {
  try {
    const url = new URL(loginUrl);
    url.searchParams.set("passkey", "1");
    return url.toString();
  } catch {
    if (/(?:^|[?&])passkey=/.test(loginUrl)) return loginUrl;
    return `${loginUrl}${loginUrl.includes("?") ? "&" : "?"}passkey=1`;
  }
}

export function isSafeHttpRedirectUrl(value: string) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function ssoErrorFromSearch(sso: string | null) {
  return sso === "failed" ? SSO_START_ERROR : null;
}

export async function requestSsoRedirectUrl(
  apiBaseUrl: string,
  orgSlug: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const response = await fetchImpl(
    `${apiBaseUrl.replace(/\/$/, "")}/api/saml/sso/${encodeURIComponent(orgSlug)}`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    },
  );
  const body = (await response.json().catch(() => null)) as { redirect_url?: string } | null;
  if (!response.ok || !body?.redirect_url || !isSafeHttpRedirectUrl(body.redirect_url)) {
    return null;
  }
  return body.redirect_url;
}
