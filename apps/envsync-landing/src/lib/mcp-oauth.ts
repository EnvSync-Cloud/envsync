import { runtimeConfig } from "@/lib/runtime-config";

const FLOW_KEY = "envsync_mcp_oauth_flow";
const BLOCKED_REDIRECT_PROTOCOLS = new Set(["javascript:", "data:", "file:", "blob:", "vbscript:"]);

export interface McpOAuthScope {
  name: string;
  label: string;
  description?: string;
  optional: boolean;
  sensitive?: boolean;
}

export interface McpOAuthOrg {
  id: string;
  name: string;
  slug: string;
}

export interface McpOAuthContext {
  step: "login" | "mfa" | "organization" | "consent";
  client_id: string;
  client_name: string;
  username?: string;
  login_hint?: string;
  password: boolean;
  providers: string[];
  scopes: McpOAuthScope[];
  organizations?: McpOAuthOrg[];
  empty_orgs?: boolean;
  mcp?: boolean;
}

export interface McpOAuthResult {
  step?: McpOAuthContext["step"];
  flow?: string;
  redirect_to?: string;
  error?: string;
  error_description?: string;
}

export function isMcpOAuthMode(search: string): boolean {
  return new URLSearchParams(search).get("mode") === "oauth";
}

/** Keep the flow token in this tab. The address bar copy is removed by the page. */
export function rememberMcpOAuthFlow(storage: Pick<Storage, "setItem">, flow: string) {
  const value = flow.trim();
  if (!value) return;
  storage.setItem(FLOW_KEY, value);
}

export function readMcpOAuthFlow(storage: Pick<Storage, "getItem">): string {
  try {
    return storage.getItem(FLOW_KEY)?.trim() || "";
  } catch {
    return "";
  }
}

/**
 * The query wins when Atrium just redirected here. Otherwise the tab's stored
 * token is the one login rotated into memory.
 */
export function resolveMcpOAuthFlow(search: string, storage: Pick<Storage, "getItem" | "setItem">): string {
  const query = new URLSearchParams(search).get("flow")?.trim() || "";
  if (query) {
    rememberMcpOAuthFlow(storage, query);
    return query;
  }
  return readMcpOAuthFlow(storage);
}

export function mcpOAuthSocialURL(authBase: string, provider: "google" | "github", flow: string): string {
  const url = new URL(`${authBase.replace(/\/$/, "")}/oauth/hosted/social/${provider}`);
  url.searchParams.set("flow", flow);
  return url.toString();
}

export function safeOAuthRedirect(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 4096) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (BLOCKED_REDIRECT_PROTOCOLS.has(parsed.protocol)) return null;
  if (parsed.username || parsed.password) return null;
  return trimmed;
}

export function mcpOAuthError(code: string | undefined, description: string | undefined): string {
  if (description && description.trim()) return description.trim();
  switch (code) {
    case "invalid_grant":
    case "invalid_flow":
      return "This sign-in has expired. Start again from the application.";
    case "provider_not_found":
      return "That sign-in method isn't available.";
    case "email_in_use":
      return "That email already has an account. Sign in with your password.";
    case "email_missing":
      return "Your provider didn't return a verified email.";
    case "account_disabled":
      return "This account is disabled.";
    default:
      return "Sign-in could not be completed. Start again from the application.";
  }
}

async function postMcpOAuth(path: string, body: Record<string, unknown>): Promise<McpOAuthResult & McpOAuthContext> {
  const base = runtimeConfig.apiBaseUrl.replace(/\/$/, "");
  const response = await fetch(`${base}/api/auth/mcp-oauth/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => null)) as (McpOAuthResult & McpOAuthContext) | null;
  if (!payload) {
    throw new Error("Sign-in could not be completed. Try again.");
  }
  if (!response.ok) {
    throw new Error(mcpOAuthError(payload.error, payload.error_description));
  }
  if (payload.redirect_to && !safeOAuthRedirect(payload.redirect_to)) {
    throw new Error("The application redirect was rejected.");
  }
  return payload;
}

export function loadMcpOAuthContext(flow: string) {
  return postMcpOAuth("context", { flow });
}

export function submitMcpOAuthLogin(input: { flow: string; username: string; password: string }) {
  return postMcpOAuth("login", {
    flow: input.flow,
    username: input.username,
    password: input.password,
  });
}

export function submitMcpOAuthMfa(input: { flow: string; code: string }) {
  return postMcpOAuth("mfa", input);
}

export function submitMcpOAuthOrganization(input: { flow: string; organization?: string; decision?: "continue" | "deny" }) {
  return postMcpOAuth("organization", {
    flow: input.flow,
    organization: input.organization ?? "",
    decision: input.decision ?? "continue",
  });
}

export function submitMcpOAuthConsent(input: {
  flow: string;
  decision: "approve" | "deny";
  scopes?: string[];
  organization?: string;
}) {
  return postMcpOAuth("consent", {
    flow: input.flow,
    decision: input.decision,
    scopes: input.scopes ?? [],
    organization: input.organization ?? "",
  });
}

const socialExchanges = new Map<string, ReturnType<typeof submitMcpOAuthSocial>>();

export function submitMcpOAuthSocial(input: { flow: string; code: string }) {
  return postMcpOAuth("social", input);
}

/** One exchange per code. React's dev remount must not burn the single-use code twice. */
export function exchangeMcpOAuthSocial(input: { flow: string; code: string }) {
  const key = `${input.flow}\n${input.code}`;
  const existing = socialExchanges.get(key);
  if (existing) return existing;
  const pending = submitMcpOAuthSocial(input);
  socialExchanges.set(key, pending);
  return pending;
}
