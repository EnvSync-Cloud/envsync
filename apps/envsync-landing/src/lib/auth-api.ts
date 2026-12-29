import { api } from "@/lib/api";
import { runtimeConfig } from "@/lib/runtime-config";

const SSO_START_ERROR = "We couldn't start SSO for that organization.";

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

/** Returning-user "Continue with EnvSync" — the API returns a loginUrl the browser follows. */
export async function createWebLogin(): Promise<string> {
  const response = await api.access.createWebLogin();
  const loginUrl = (response as { loginUrl?: string }).loginUrl;
  if (!loginUrl || !isSafeHttpRedirectUrl(loginUrl)) {
    throw new Error("We couldn't start sign-in. Please try again.");
  }
  return loginUrl;
}
