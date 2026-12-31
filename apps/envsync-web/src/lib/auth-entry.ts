import { joinAddress } from "@/lib/org-address";

/** Enough of a URL to decide where the landing auth card lives. */
export type AuthLocation = {
  protocol: string;
  host: string;
  hostname: string;
};

export type AuthDecision =
  | { type: "redirect"; href: string }
  | { type: "recover"; problem: string }
  | { type: "oidc" };

const SSO_PROBLEM = "Your company's sign-in page didn't let you in. Try again.";
const NO_ORGANIZATION = "This account isn't in an organization yet.";

const isLocalHost = (hostname: string) =>
  hostname === "localhost" ||
  hostname === "127.0.0.1" ||
  hostname.endsWith(".localhost") ||
  hostname.endsWith(".lvh.me") ||
  hostname === "lvh.me" ||
  hostname.endsWith(".local");

export function locationFromUrl(value: string): AuthLocation {
  const url = new URL(value);
  return { protocol: url.protocol, host: url.host, hostname: url.hostname };
}

/** Adds query parameters. Values are encoded by the URL parser. */
export function withSearch(url: string, query: Record<string, string | undefined>): string {
  const next = new URL(url);
  for (const [key, value] of Object.entries(query)) {
    if (value) next.searchParams.set(key, value);
    else next.searchParams.delete(key);
  }
  return next.toString();
}

/**
 * The landing site's unified auth card.
 * A configured landing URL wins. Otherwise the dashboard host is rewritten:
 * local `app.localhost:8001` becomes `localhost:8002`, and production `app.` is stripped.
 */
export function landingAuthUrl(location: AuthLocation, landingPageUrl?: string | null): string {
  const configured = landingPageUrl?.trim().replace(/\/+$/, "");
  if (configured) return `${configured}/auth`;
  if (isLocalHost(location.hostname)) {
    const landingHost = location.hostname.startsWith("app.")
      ? location.hostname.slice(4)
      : location.hostname;
    return `${location.protocol}//${landingHost}:8002/auth`;
  }
  if (location.hostname.startsWith("app.")) {
    return `${location.protocol}//${location.host.slice(4)}/auth`;
  }
  return `${location.protocol}//${location.host}/auth`;
}

/** Where an invitation link should open. Hosted uses the auth card. Self-host stays on the dashboard. */
export function inviteAcceptUrl(input: {
  hosted: boolean;
  token: string;
  dashboardUrl: string;
  landingPageUrl?: string | null;
}): string {
  const dashboard = input.dashboardUrl.replace(/\/+$/, "");
  if (!input.hosted) return `${dashboard}/accept-invite/${encodeURIComponent(input.token)}`;
  return withSearch(landingAuthUrl(locationFromUrl(dashboard), input.landingPageUrl), {
    invite_code: input.token,
  });
}

/**
 * Where `/login` sends the browser. The dashboard does not render its own sign-in form.
 * Hosted, including a signed-in person with no organization, goes to the landing card.
 * Self-host starts the operator's sign-in, except a failed company sign-in, which stays
 * here long enough to say what happened.
 */
export function decideAuthEntry(input: {
  hosted: boolean;
  firstVisit: boolean;
  hasSession: boolean;
  orgSlug: string | null;
  ssoFailed: boolean;
  location: AuthLocation;
  landingPageUrl?: string | null;
}): AuthDecision {
  if (input.firstVisit) return { type: "redirect", href: "/setup" };
  if (input.hasSession && input.orgSlug) {
    return { type: "redirect", href: joinAddress({ slug: input.orgSlug, path: "/projects" }) };
  }
  if (input.hosted) {
    const card = landingAuthUrl(input.location, input.landingPageUrl);
    return {
      type: "redirect",
      href: input.ssoFailed ? withSearch(card, { sso: "failed" }) : card,
    };
  }
  if (input.hasSession) return { type: "recover", problem: NO_ORGANIZATION };
  if (input.ssoFailed) return { type: "recover", problem: SSO_PROBLEM };
  return { type: "oidc" };
}
