import { runtimeConfig } from "@/utils/runtime-config";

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

/**
 * Paths the dashboard serves to unauthenticated visitors. Never loop them through a login
 * redirect — the `/login` page is gone and sign-in happens on the landing card or the operator IdP.
 */
export function isPublicAuthPath(pathname: string) {
  return (
    pathname === "/setup" ||
    pathname === "/auth/callback" ||
    pathname === "/onboard/complete" ||
    pathname.startsWith("/accept-invite/")
  );
}

export function shouldRedirectUnauthenticated(
  pathname: string,
  options: { accessToken: string | null; errorCode?: string },
) {
  if (isPublicAuthPath(pathname)) return false;
  if (options.errorCode === "DPOP_REVOKED") return true;
  if (options.accessToken) return false;
  return true;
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

/**
 * Unauthenticated redirect target. Hosted sends the visitor to the marketing site's auth card.
 * Self-hosted keeps the browser inside the dashboard — the operator's OIDC redirect is driven
 * by `redirectToLogin()` in `api/base.ts`, which calls `/api/access/web` directly.
 */
export function landingAuthUrl(location: {
  protocol: string;
  host: string;
  hostname: string;
} = typeof window === "undefined"
  ? { protocol: "https:", host: "envsync.cloud", hostname: "envsync.cloud" }
  : window.location): string {
  const isLocalDevHost =
    location.hostname === "localhost" ||
    location.hostname === "127.0.0.1" ||
    location.hostname.endsWith("lvh.me") ||
    location.hostname.endsWith(".local");
  // Local dev goes first: `app.lvh.me:8001` would otherwise match the production
  // `app.` subdomain rule and produce `lvh.me:8001` — the dashboard port, not the
  // landing port 8002 where /auth actually serves. Strip `app.` and pin landing's
  // dev port so the cross-origin login cookie lands on the right host.
  if (isLocalDevHost) {
    const landingHost = location.hostname.startsWith("app.")
      ? location.hostname.slice(4)
      : location.hostname;
    return `${location.protocol}//${landingHost}:8002/auth`;
  }
  // Production dashboard subdomain → strip `app.` to reach the landing site.
  if (location.hostname.startsWith("app.")) {
    return `${location.protocol}//${location.host.slice(4)}/auth`;
  }
  // Fallback: same origin — the operator is probably hosting landing + dashboard together.
  return `${location.protocol}//${location.host}/auth`;
}

export function isSelfhostedDeployment(): boolean {
  return runtimeConfig.deploymentMode === "selfhosted";
}
