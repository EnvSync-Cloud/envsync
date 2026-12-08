import { afterEach, describe, expect, test } from "bun:test";

import {
	applyDcrDiscovery,
	canonicalAllowlistEntry,
	createDcrRateLimiter,
	dcrPolicyForConfig,
	redirectAllowlistConfigIssue,
	redirectAllowlistFromConfig,
	reviewDcrRegistration,
	validateRedirectUri,
	type DcrPolicy,
	type DcrRejection,
} from "@/services/mcp/dcr-policy";
import {
	clearOAuthDiscoveryCache,
	loadAuthorizationServerMetadata,
	normalizeIssuer,
	type McpDiscoveryConfig,
} from "@/services/mcp/oauth-discovery";
import { config, env } from "@/utils/env";

import { testRequest } from "../helpers/request";

const ORIGINAL_DCR = config.MCP_DCR_ENABLED;

afterEach(() => {
	config.MCP_DCR_ENABLED = ORIGINAL_DCR;
	clearOAuthDiscoveryCache();
});

function policy(overrides: Partial<DcrPolicy> = {}): DcrPolicy {
	return {
		enabled: true,
		redirectAllowlist: ["https://app.example/cb", "https://client.example/oauth/callback"],
		rateLimitMax: 10,
		rateLimitWindowMs: 60_000,
		...overrides,
	};
}

function registration(overrides: Record<string, unknown> = {}) {
	return {
		client_name: "Example MCP client",
		redirect_uris: ["http://127.0.0.1:6274/callback"],
		token_endpoint_auth_method: "none",
		code_challenge_method: "S256",
		...overrides,
	};
}

function review(
	body: unknown,
	overrides: Partial<DcrPolicy> = {},
	ip = "203.0.113.10",
	now = 1_000,
) {
	const current = policy(overrides);
	return reviewDcrRegistration(
		body,
		current,
		createDcrRateLimiter(current.rateLimitMax, current.rateLimitWindowMs),
		ip,
		now,
	);
}

function rejection(result: { ok: boolean }): DcrRejection {
	expect(result.ok).toBe(false);
	return result as DcrRejection;
}

describe("redirect URIs", () => {
	const allow = ["https://app.example/cb", "https://client.example/oauth/callback"];

	test("accepts loopback http on localhost, 127.0.0.1, and [::1] for any port", () => {
		for (const uri of [
			"http://127.0.0.1:6274/callback",
			"http://127.0.0.1/callback",
			"http://localhost:1/cb",
			"http://LOCALHOST/cb",
			"http://[::1]:65535/oauth/callback",
			"http://[::1]/cb",
			"http://[0:0:0:0:0:0:0:1]:9/cb",
		]) {
			expect(validateRedirectUri(uri, [])).toBeNull();
		}
	});

	test("accepts https on a loopback host without an allow-list entry", () => {
		expect(validateRedirectUri("https://localhost:8443/cb", [])).toBeNull();
		expect(validateRedirectUri("https://127.0.0.1/cb", [])).toBeNull();
		expect(validateRedirectUri("https://[::1]:443/cb", [])).toBeNull();
	});

	test("accepts an https callback that is on the allow-list", () => {
		expect(validateRedirectUri("https://app.example/cb", allow)).toBeNull();
		expect(validateRedirectUri("https://APP.example/cb", allow)).toBeNull();
		const accepted = review(registration({ redirect_uris: ["https://app.example/cb"] }));
		expect(accepted.ok).toBe(true);
		if (accepted.ok) {
			expect(accepted.redirect_uris).toEqual(["https://app.example/cb"]);
			expect(accepted.consent_required).toBe(true);
			expect(accepted.token_endpoint_auth_method).toBe("none");
			expect(accepted.code_challenge_method).toBe("S256");
		}
	});

	test("accepts each named allow-list callback", () => {
		expect(validateRedirectUri("https://client.example/oauth/callback", allow)).toBeNull();
		const parsed = redirectAllowlistFromConfig(
			"https://app.example/cb, http://127.0.0.1:6274/callback",
		);
		expect(parsed).toEqual(["https://app.example/cb", "http://127.0.0.1:6274/callback"]);
		expect(validateRedirectUri("https://app.example/cb", parsed)).toBeNull();
	});

	test("rejects http on a non-loopback host", () => {
		for (const uri of ["http://app.example/cb", "http://10.1.2.3/cb", "http://localhost.example/cb"]) {
			const issue = validateRedirectUri(uri, allow);
			expect(issue?.error).toBe("invalid_redirect_uri");
			expect(issue?.error_description).toBe(
				"Redirect URI must use https, or http on a loopback address (localhost, 127.0.0.1, or [::1]).",
			);
		}
		const listed = validateRedirectUri("http://app.example/cb", ["http://app.example/cb"]);
		expect(listed?.error).toBe("invalid_redirect_uri");
		expect(canonicalAllowlistEntry("http://app.example/cb")).toBeNull();
	});

	test("rejects a fragment", () => {
		for (const uri of ["http://127.0.0.1:8080/cb#frag", "https://app.example/cb#x"]) {
			const issue = validateRedirectUri(uri, allow);
			expect(issue?.error).toBe("invalid_redirect_uri");
			expect(issue?.error_description).toBe("Redirect URI must not include a fragment.");
		}
	});

	test("rejects a wildcard", () => {
		for (const uri of ["https://*.example.com/cb", "http://127.0.0.1:*/cb", "https://app.example/cb/*"]) {
			const issue = validateRedirectUri(uri, ["https://*.example.com/cb", "https://app.example/cb/*"]);
			expect(issue?.error).toBe("invalid_redirect_uri");
			expect(issue?.error_description).toBe("Redirect URI must not include a wildcard.");
		}
	});

	test("rejects javascript and other non-URL schemes", () => {
		for (const uri of ["javascript:alert(1)", "data:text/html,hi", "file:///tmp/cb", "not a url", "", "/callback"]) {
			const issue = validateRedirectUri(uri, allow);
			expect(issue?.error).toBe("invalid_redirect_uri");
			expect(issue?.error_description.length ?? 0).toBeGreaterThan(10);
		}
		expect(validateRedirectUri("javascript:alert(1)", allow)?.error_description).toContain("loopback");
		expect(validateRedirectUri("not a url", allow)?.error_description).toContain("absolute http or https URL");
	});

	test("rejects a public https callback that is not allow-listed", () => {
		const issue = validateRedirectUri("https://other.example/cb", allow);
		expect(issue?.error).toBe("invalid_redirect_uri");
		expect(issue?.error_description).toBe("Redirect URI is not on the allowed callback list.");
		expect(validateRedirectUri("https://app.example/cb/", allow)?.error).toBe("invalid_redirect_uri");
		expect(validateRedirectUri("https://app.example/cb?x=1", allow)?.error).toBe("invalid_redirect_uri");
	});

	test("rejects a registration whose redirect list contains one bad URI", () => {
		const result = rejection(
			review(registration({ redirect_uris: ["http://127.0.0.1:1/ok", "http://public.example/cb"] })),
		);
		expect(result.status).toBe(400);
		expect(result.error).toBe("invalid_redirect_uri");
	});
});

describe("PKCE, public clients, and consent", () => {
	test("requires code_challenge_method S256", () => {
		expect(review(registration()).ok).toBe(true);

		const plain = rejection(review(registration({ code_challenge_method: "plain" })));
		expect(plain.error).toBe("invalid_client_metadata");
		expect(plain.error_description).toBe(
			"code_challenge_method must be S256. The plain method is not accepted.",
		);

		const missing = rejection(review(registration({ code_challenge_method: undefined })));
		expect(missing.error).toBe("invalid_client_metadata");
		expect(missing.error_description).toBe("code_challenge_method is required and must be S256.");

		const other = rejection(review(registration({ code_challenge_method: "s256" })));
		expect(other.error_description).toBe("code_challenge_method must be S256.");
	});

	test("requires token_endpoint_auth_method none", () => {
		const missing = rejection(review(registration({ token_endpoint_auth_method: undefined })));
		expect(missing.error).toBe("invalid_client_metadata");
		expect(missing.error_description).toBe("token_endpoint_auth_method is required and must be none.");

		const basic = rejection(review(registration({ token_endpoint_auth_method: "client_secret_basic" })));
		expect(basic.error).toBe("invalid_client_metadata");
		expect(basic.error_description).toBe(
			"token_endpoint_auth_method must be none. Public clients do not use a client secret.",
		);
	});

	test("rejects a client that tries to skip consent", () => {
		for (const overrides of [
			{ skip_consent: true },
			{ consent_required: false },
			{ require_consent: false },
			{ prompt: "none" },
		]) {
			const result = rejection(review(registration(overrides)));
			expect(result.error).toBe("invalid_client_metadata");
			expect(result.error_description).toBe("Consent is required and cannot be skipped.");
		}
		expect(review(registration({ skip_consent: false, consent_required: true })).ok).toBe(true);
	});
});

describe("registration rate limit", () => {
	test("refuses the attempt that passes the per-IP limit", () => {
		const current = policy({ rateLimitMax: 2, rateLimitWindowMs: 1_000 });
		const limiter = createDcrRateLimiter(current.rateLimitMax, current.rateLimitWindowMs);
		const body = registration();
		expect(reviewDcrRegistration(body, current, limiter, "203.0.113.8", 0).ok).toBe(true);
		expect(reviewDcrRegistration(body, current, limiter, "203.0.113.8", 10).ok).toBe(true);
		const blocked = rejection(reviewDcrRegistration(body, current, limiter, "203.0.113.8", 20));
		expect(blocked.status).toBe(429);
		expect(blocked.error).toBe("too_many_requests");
		expect(blocked.error_description).toBe(
			"Too many registration attempts from this address. Try again later.",
		);
		expect(blocked.retry_after_seconds).toBeGreaterThan(0);
		expect(reviewDcrRegistration(body, current, limiter, "203.0.113.9", 20).ok).toBe(true);
		expect(reviewDcrRegistration(body, current, limiter, "203.0.113.8", 1_000).ok).toBe(true);
	});

	test("does not count attempts while registration is disabled", () => {
		const limiter = createDcrRateLimiter(1, 60_000);
		const off = rejection(
			reviewDcrRegistration(registration(), policy({ enabled: false }), limiter, "203.0.113.4", 0),
		);
		expect(off.status).toBe(403);
		expect(off.error).toBe("registration_disabled");
		expect(off.error_description).toBe("Dynamic client registration is disabled.");
		expect(reviewDcrRegistration(registration(), policy(), limiter, "203.0.113.4", 0).ok).toBe(true);
	});
});

describe("discovery registration_endpoint", () => {
	function cfg(enabled: boolean): McpDiscoveryConfig {
		return {
			publicBaseUrl: "https://mcp.example.test",
			port: "4000",
			issuer: "https://issuer.example.test/",
			atriumInternalUrl: "http://atrium.dcr.test:9",
			dcrEnabled: enabled,
		};
	}

	function fetchDocument(document: Record<string, unknown>) {
		const calls: string[] = [];
		const fetchImpl = (async (input: RequestInfo | URL) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
			calls.push(url);
			return Response.json(document);
		}) as unknown as typeof fetch;
		return { calls, fetchImpl };
	}

	test("omits registration_endpoint when DCR is off and advertises it when DCR is on", async () => {
		const upstream = {
			issuer: "https://issuer.example.test",
			authorization_endpoint: "https://issuer.example.test/oauth/authorize",
			token_endpoint: "https://issuer.example.test/oauth/token",
			registration_endpoint: "https://other.example/oauth/register",
			from_atrium: true,
		};
		const { calls, fetchImpl } = fetchDocument(upstream);

		clearOAuthDiscoveryCache();
		const off = await loadAuthorizationServerMetadata("oauth", cfg(false), fetchImpl);
		expect(off.from_atrium).toBe(true);
		expect(off.token_endpoint).toBe(upstream.token_endpoint);
		expect(off.registration_endpoint).toBeUndefined();
		expect("registration_endpoint" in off).toBe(false);
		expect(upstream.registration_endpoint).toBe("https://other.example/oauth/register");

		const offAgain = await loadAuthorizationServerMetadata("oauth", cfg(false), fetchImpl);
		expect(offAgain.registration_endpoint).toBeUndefined();
		expect(calls).toHaveLength(1);

		const on = await loadAuthorizationServerMetadata("oauth", cfg(true), fetchImpl);
		expect(on.registration_endpoint).toBe("https://issuer.example.test/oauth/register");
		expect(on.from_atrium).toBe(true);
		expect(calls).toHaveLength(2);

		const offAfter = await loadAuthorizationServerMetadata("oauth", cfg(false), fetchImpl);
		expect(offAfter.registration_endpoint).toBeUndefined();
		expect(offAfter.token_endpoint).toBe(upstream.token_endpoint);
	});

	test("adds registration_endpoint to fallback metadata only while DCR is on", async () => {
		const failing = (async () => {
			throw new Error("connection refused");
		}) as unknown as typeof fetch;

		clearOAuthDiscoveryCache();
		const off = await loadAuthorizationServerMetadata("oidc", cfg(false), failing);
		expect(off.issuer).toBe("https://issuer.example.test");
		expect(off.token_endpoint).toBe("https://issuer.example.test/oauth/token");
		expect(off.registration_endpoint).toBeUndefined();

		clearOAuthDiscoveryCache();
		const on = await loadAuthorizationServerMetadata("oidc", cfg(true), failing);
		expect(on.registration_endpoint).toBe("https://issuer.example.test/oauth/register");
		expect(on.jwks_uri).toBe("https://issuer.example.test/oidc/jwks");
	});

	test("shapes a document without changing the caller's object", () => {
		const upstream = {
			issuer: "https://issuer.example.test",
			registration_endpoint: "https://other.example/oauth/register",
		};
		const off = applyDcrDiscovery(upstream, false, "https://issuer.example.test");
		expect(off.registration_endpoint).toBeUndefined();
		expect(upstream.registration_endpoint).toBe("https://other.example/oauth/register");
		const on = applyDcrDiscovery(upstream, true, "https://issuer.example.test");
		expect(on.registration_endpoint).toBe("https://issuer.example.test/oauth/register");
	});

	test("serves authorization-server metadata with the endpoint only while DCR is enabled", async () => {
		const issuer = normalizeIssuer(config.ATRIUM_ISSUER);
		const endpoint = `${issuer}/oauth/register`;

		config.MCP_DCR_ENABLED = false;
		clearOAuthDiscoveryCache();
		const oauthOff = await testRequest("/.well-known/oauth-authorization-server");
		expect(oauthOff.status).toBe(200);
		const oauthOffBody = await oauthOff.json();
		expect(oauthOffBody.issuer).toBe(issuer);
		expect(oauthOffBody.registration_endpoint).toBeUndefined();

		clearOAuthDiscoveryCache();
		const oidcOff = await testRequest("/.well-known/openid-configuration");
		expect(oidcOff.status).toBe(200);
		expect((await oidcOff.json()).registration_endpoint).toBeUndefined();

		config.MCP_DCR_ENABLED = true;
		clearOAuthDiscoveryCache();
		const oauthOn = await testRequest("/.well-known/oauth-authorization-server");
		expect(oauthOn.status).toBe(200);
		expect((await oauthOn.json()).registration_endpoint).toBe(endpoint);

		clearOAuthDiscoveryCache();
		const oidcOn = await testRequest("/.well-known/openid-configuration");
		expect(oidcOn.status).toBe(200);
		expect((await oidcOn.json()).registration_endpoint).toBe(endpoint);
	});
});

describe("DCR config defaults", () => {
	test("defaults on, and a set value is on only for the string true", () => {
		const disabled = rejection(review(registration(), { enabled: false }));
		expect(disabled.error).toBe("registration_disabled");

		const source: Record<string, unknown> = { ...process.env };
		delete source.MCP_DCR_ENABLED;
		const unset = env.safeParse(source);
		expect(unset.success).toBe(true);
		if (unset.success) {
			expect(unset.data.MCP_DCR_ENABLED).toBe(true);
			expect(
				dcrPolicyForConfig({
					MCP_DCR_ENABLED: unset.data.MCP_DCR_ENABLED,
					MCP_DCR_REDIRECT_ALLOWLIST: unset.data.MCP_DCR_REDIRECT_ALLOWLIST,
					MCP_DCR_RATE_LIMIT_MAX: unset.data.MCP_DCR_RATE_LIMIT_MAX,
					MCP_DCR_RATE_LIMIT_WINDOW_MS: unset.data.MCP_DCR_RATE_LIMIT_WINDOW_MS,
				}),
			).toMatchObject({ enabled: true, rateLimitMax: 10, rateLimitWindowMs: 60_000 });
		}

		const exact = env.safeParse({ ...process.env, MCP_DCR_ENABLED: "true" });
		expect(exact.success).toBe(true);
		if (exact.success) expect(exact.data.MCP_DCR_ENABLED).toBe(true);

		const off = env.safeParse({ ...process.env, MCP_DCR_ENABLED: "false" });
		expect(off.success).toBe(true);
		if (off.success) expect(off.data.MCP_DCR_ENABLED).toBe(false);

		const other = env.safeParse({ ...process.env, MCP_DCR_ENABLED: "TRUE" });
		expect(other.success).toBe(true);
		if (other.success) expect(other.data.MCP_DCR_ENABLED).toBe(false);

		const empty = env.safeParse({ ...process.env, MCP_DCR_ENABLED: "" });
		expect(empty.success).toBe(true);
		if (empty.success) expect(empty.data.MCP_DCR_ENABLED).toBe(false);
	});

	test("checks the allow-list and rate-limit settings at startup", () => {
		expect(redirectAllowlistConfigIssue(undefined)).toBeNull();
		expect(redirectAllowlistConfigIssue("")).toBeNull();
		expect(
			redirectAllowlistConfigIssue("https://app.example/cb, http://127.0.0.1:6274/callback"),
		).toBeNull();
		expect(redirectAllowlistConfigIssue("javascript:alert(1)")).toContain("MCP_DCR_REDIRECT_ALLOWLIST");
		expect(redirectAllowlistConfigIssue("http://public.example/cb")).toContain("https callbacks");

		const badList = env.safeParse({
			...process.env,
			MCP_DCR_REDIRECT_ALLOWLIST: "javascript:alert(1)",
		});
		expect(badList.success).toBe(false);
		if (!badList.success) {
			expect(badList.error.issues.some(issue => issue.path.join(".") === "MCP_DCR_REDIRECT_ALLOWLIST")).toBe(
				true,
			);
		}

		const badMax = env.safeParse({ ...process.env, MCP_DCR_RATE_LIMIT_MAX: "0" });
		expect(badMax.success).toBe(false);
		const badWindow = env.safeParse({ ...process.env, MCP_DCR_RATE_LIMIT_WINDOW_MS: "5" });
		expect(badWindow.success).toBe(false);
		const good = env.safeParse({
			...process.env,
			MCP_DCR_ENABLED: "false",
			MCP_DCR_REDIRECT_ALLOWLIST: "https://app.example/cb",
			MCP_DCR_RATE_LIMIT_MAX: "10",
			MCP_DCR_RATE_LIMIT_WINDOW_MS: "60000",
		});
		expect(good.success).toBe(true);
		if (good.success) {
			expect(good.data.MCP_DCR_ENABLED).toBe(false);
			expect(
				dcrPolicyForConfig({
					MCP_DCR_ENABLED: good.data.MCP_DCR_ENABLED,
					MCP_DCR_REDIRECT_ALLOWLIST: good.data.MCP_DCR_REDIRECT_ALLOWLIST,
					MCP_DCR_RATE_LIMIT_MAX: good.data.MCP_DCR_RATE_LIMIT_MAX,
					MCP_DCR_RATE_LIMIT_WINDOW_MS: good.data.MCP_DCR_RATE_LIMIT_WINDOW_MS,
				}).redirectAllowlist,
			).toEqual(["https://app.example/cb"]);
		}
	});
});
