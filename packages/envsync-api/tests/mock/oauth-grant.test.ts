import { describe, expect, test } from "bun:test";

import {
	accessTokenNeedsRefresh,
	assertOAuthRedirectUri,
	expiresAtFromExpiresIn,
	OAUTH_REFRESH_SKEW_MS,
	parseOAuthConfig,
	parseOAuthTokenResponse,
} from "@/helpers/oauth-grant";

describe("oauth grant helpers", () => {
	test("accepts CLI loopback and dashboard callback URIs", () => {
		expect(assertOAuthRedirectUri("http://127.0.0.1:18765/callback")).toContain("127.0.0.1");
		expect(assertOAuthRedirectUri("http://localhost:9/callback")).toContain("localhost");
		expect(
			assertOAuthRedirectUri(
				"https://app.envsync.example/org/agent-access/oauth/callback",
				"https://app.envsync.example",
			),
		).toContain("/org/agent-access/oauth/callback");
		expect(
			assertOAuthRedirectUri(
				"http://app.lvh.me:8001/org/agent-access/oauth/callback",
				"http://app.lvh.me:8001",
			),
		).toContain("app.lvh.me");
	});

	test("rejects open redirects", () => {
		expect(() => assertOAuthRedirectUri("https://evil.example/callback")).toThrow();
		expect(() => assertOAuthRedirectUri("http://example.com/callback")).toThrow();
		expect(() =>
			assertOAuthRedirectUri(
				"https://evil.example/org/agent-access/oauth/callback",
				"https://app.envsync.example",
			),
		).toThrow();
		expect(() =>
			assertOAuthRedirectUri(
				"http://app.lvh.me:8001/org/agent-access/oauth/callback",
				"https://app.envsync.example",
			),
		).toThrow();
		expect(() => assertOAuthRedirectUri("http://127.0.0.1/callback?next=https://evil.example")).toThrow();
	});

	test("parses Slack ok:false as a failed grant", () => {
		expect(parseOAuthTokenResponse({ ok: false, error: "invalid_grant" })).toBeNull();
		expect(parseOAuthTokenResponse({ ok: true, access_token: "xoxp-1", refresh_token: "r", expires_in: 3600 })).toEqual({
			access_token: "xoxp-1",
			refresh_token: "r",
			expires_in: 3600,
		});
		expect(parseOAuthTokenResponse({
			ok: true,
			authed_user: { access_token: "xoxp-nested", refresh_token: "nr", expires_in: 12 },
		})).toEqual({
			access_token: "xoxp-nested",
			refresh_token: "nr",
			expires_in: 12,
		});
	});

	test("refresh skew treats missing expiry as still valid", () => {
		expect(accessTokenNeedsRefresh(undefined)).toBe(false);
		expect(accessTokenNeedsRefresh(Date.now() + OAUTH_REFRESH_SKEW_MS + 5_000)).toBe(false);
		expect(accessTokenNeedsRefresh(Date.now() + 1_000)).toBe(true);
		expect(expiresAtFromExpiresIn(30, 1_000)).toBe(31_000);
	});

	test("parses oauth_config snapshots", () => {
		expect(parseOAuthConfig({
			resource: "https://mcp.notion.com/mcp",
			dcr: true,
			token_auth: "none",
			scope_param: "user_scope",
			registration_endpoint: "https://mcp.notion.com/register",
		})).toEqual({
			resource: "https://mcp.notion.com/mcp",
			dcr: true,
			token_auth: "none",
			scope_param: "user_scope",
			registration_endpoint: "https://mcp.notion.com/register",
		});
	});
});
