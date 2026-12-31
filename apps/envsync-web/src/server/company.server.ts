import "@tanstack/react-start/server-only";
import { deleteCookie, getRequestHeader } from "@tanstack/react-start/server";

import { AppError } from "@/lib/app-error";

import { cookieHeader, type Jar, readCookies } from "./cookies.server";
import { serverEnv } from "./env.server";
import { publicFetch } from "./public-api.server";
import { openSession } from "./session.server";

/** Set by the API once the company's sign-in page has vouched for someone. */
const HANDED_OVER = ["access_token", "envsync_csrf", "envsync_active_membership"];
/** Left behind by the dashboard that kept its session in the browser. */
const LEFTOVER = ["refresh_token", "envsync_id_token", "envsync_dpop"];

/** Mirrors the API, which shares its cookies with the dashboard one level above both. */
export function sharedDomain(appUrl: string) {
  const { hostname } = new URL(appUrl);
  const parts = hostname.split(".");
  if (parts.length < 3 || /^[0-9.]+$/.test(hostname) || hostname.includes(":")) return undefined;
  return `.${parts.slice(1).join(".")}`;
}

export async function startCompanyLogin(slug: string): Promise<string | null> {
  const response = await publicFetch(`/api/saml/sso/${encodeURIComponent(slug)}`, { body: {} });
  if (response.status >= 500) {
    throw new AppError("Single sign-on isn't available right now. Try again in a moment.", 503);
  }
  const body = (await response.json().catch(() => null)) as { redirect_url?: string } | null;
  if (!response.ok || !body?.redirect_url || !URL.canParse(body.redirect_url)) return null;
  // An admin typed this address, and it is about to be opened.
  return /^https?:$/.test(new URL(body.redirect_url).protocol) ? body.redirect_url : null;
}

/** Moves the API's own session out of the browser and into ours. False when there isn't one. */
export async function adoptCompanyLogin(): Promise<boolean> {
  const sent = readCookies(getRequestHeader("cookie") ?? null);
  const jar: Jar = {};
  for (const name of HANDED_OVER) if (sent[name]) jar[name] = sent[name];
  if (!jar.access_token) return false;
  const response = await publicFetch("/api/auth/me", { headers: { Cookie: cookieHeader(jar) } });
  if (response.ok) await openSession({ jar });
  const domain = sharedDomain(serverEnv().appUrl);
  for (const name of [...HANDED_OVER, ...LEFTOVER]) {
    for (const path of ["/", "/api"]) {
      deleteCookie(name, { path });
      if (domain) deleteCookie(name, { path, domain });
    }
  }
  return response.ok;
}
