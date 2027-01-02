import { describe, expect, test } from "bun:test";

import {
  isMcpOAuthMode,
  mcpOAuthSocialURL,
  rememberMcpOAuthFlow,
  resolveMcpOAuthFlow,
  safeOAuthRedirect,
} from "./mcp-oauth";

function memory() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe("hosted MCP OAuth handoff", () => {
  test("mode=oauth is the hosted card and other modes stay on the product card", () => {
    expect(isMcpOAuthMode("?mode=oauth&flow=abc")).toBe(true);
    expect(isMcpOAuthMode("?mode=reset&token=abc")).toBe(false);
    expect(isMcpOAuthMode("?mode=signin")).toBe(false);
    expect(isMcpOAuthMode("")).toBe(false);
  });

  test("the flow token is stored for the social round trip and is not left only in the query", () => {
    const store = memory();
    expect(resolveMcpOAuthFlow("?mode=oauth&flow=start-token", store)).toBe("start-token");
    expect(resolveMcpOAuthFlow("?mode=oauth&oauth_social=one-time", store)).toBe("start-token");
    rememberMcpOAuthFlow(store, "user-token");
    expect(resolveMcpOAuthFlow("?mode=oauth", store)).toBe("user-token");
  });

  test("social login returns to Atrium with the flow and not a caller-chosen return URL", () => {
    const url = mcpOAuthSocialURL("https://auth.envsync.cloud", "google", "start-token");
    const parsed = new URL(url);
    expect(parsed.origin).toBe("https://auth.envsync.cloud");
    expect(parsed.pathname).toBe("/oauth/hosted/social/google");
    expect(parsed.searchParams.get("flow")).toBe("start-token");
    expect(parsed.searchParams.get("envsync_return_to")).toBeNull();
    expect(parsed.searchParams.get("redirect_uri")).toBeNull();
  });

  test("the final redirect allows the client callback and rejects script URLs", () => {
    expect(safeOAuthRedirect("https://client.example/cb?code=1&state=s#_")).toBe(
      "https://client.example/cb?code=1&state=s#_",
    );
    expect(safeOAuthRedirect("cursor://anysphere.cursor-mcp/oauth/callback?code=1&state=s")).toContain("cursor:");
    expect(safeOAuthRedirect("javascript:alert(1)")).toBeNull();
    expect(safeOAuthRedirect("data:text/html,hi")).toBeNull();
    expect(safeOAuthRedirect("https://user:pass@client.example/cb")).toBeNull();
    expect(safeOAuthRedirect("https://evil.example/cb")).toBe("https://evil.example/cb");
  });
});
