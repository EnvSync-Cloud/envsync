const CODE_CHALLENGE = /^[A-Za-z0-9_-]{43,128}$/;
const STATE = /^[A-Za-z0-9._~-]{8,200}$/;

const LOCAL_LANDING_AUTH = [
  "http://localhost:8002/auth",
  "http://127.0.0.1:8002/auth",
  "http://lvh.me:8002/auth",
  "http://landing.lvh.me:8002/auth",
];

function trim(url: string): string {
  return url.trim().replace(/\/$/, "");
}

function isLocalHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "lvh.me" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".lvh.me")
  );
}

/** Redirect URIs the arm hop may hand to Atrium. Local landing hosts are added only for a local app. */
export function pkceRedirectAllowlist(input: { appUrl: string; landingPageUrl?: string | null }): string[] {
  const allowed = new Set<string>();
  const app = trim(input.appUrl);
  if (app) allowed.add(`${app}/auth/callback`);
  const landing = input.landingPageUrl?.trim().replace(/\/$/, "");
  if (landing) allowed.add(`${landing}/auth`);
  if (app) {
    try {
      if (isLocalHost(new URL(app).hostname)) {
        for (const origin of LOCAL_LANDING_AUTH) allowed.add(origin);
      }
    } catch {
      // An unparseable app URL contributes no local exceptions.
    }
  }
  return [...allowed];
}

/**
 * The only `next` `/auth/arm` may redirect to: this installation's authorize
 * endpoint, with PKCE S256 and a redirect URI we already allow.
 */
export function authorizeArmLocation(input: {
  next: string;
  state: string;
  authUrl: string;
  allowedRedirects: string[];
}): string | null {
  if (!STATE.test(input.state)) return null;
  let url: URL;
  let issuer: URL;
  try {
    url = new URL(input.next);
    issuer = new URL(input.authUrl);
  } catch {
    return null;
  }
  if (url.origin !== issuer.origin || url.pathname !== "/oauth/authorize") return null;
  if (url.username || url.password || url.hash) return null;
  if (url.searchParams.get("response_type") !== "code") return null;
  if (url.searchParams.get("state") !== input.state) return null;
  if (!url.searchParams.get("client_id")) return null;
  if (url.searchParams.get("code_challenge_method") !== "S256") return null;
  if (!CODE_CHALLENGE.test(url.searchParams.get("code_challenge") ?? "")) return null;
  const redirect = url.searchParams.get("redirect_uri") ?? "";
  if (!input.allowedRedirects.includes(redirect)) return null;
  return url.toString();
}
