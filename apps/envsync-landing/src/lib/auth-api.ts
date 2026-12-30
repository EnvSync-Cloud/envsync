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

export type SocialProviderId = "github" | "google";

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

export interface SocialTicketPayload {
  provider: string;
  subject: string;
  email: string;
  email_verified: boolean;
  given_name: string;
  family_name: string;
  error_code: string;
}

/**
 * Trade the opaque social ticket for the verified profile. Called once on the
 * landing /auth page after Atrium redirects back with `?ticket=`. The POST is
 * cross-origin to the Atrium host; Atrium answers no-cache JSON.
 */
export async function exchangeSocialTicket(ticket: string): Promise<SocialTicketPayload> {
  const base = runtimeConfig.authBaseUrl.replace(/\/$/, "");
  const response = await fetch(`${base}/login/social/ticket/exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ticket }),
  });
  const body = (await response.json().catch(() => null)) as SocialTicketPayload | null;
  if (!response.ok || !body) {
    throw new Error("This sign-in link is invalid or has expired. Try again.");
  }
  return body;
}
