/**
 * Property cases for the DCR policy (`services/mcp/dcr-policy.ts`).
 *
 * The generated cases use a fixed seed, so a failure is reproducible from the
 * case index alone. The rule under test stays the documented one: a redirect
 * is accepted only as http or https on a loopback address, or as an exact
 * https callback on the allow-list. Fragments, wildcards, userinfo, backslashes
 * and control characters are rejected everywhere, and a public http callback is
 * rejected even when it is listed.
 */
import { describe, expect, test } from "bun:test";

import {
	applyDcrDiscovery,
	canonicalAllowlistEntry,
	createDcrRateLimiter,
	dcrPolicyForConfig,
	mcpDcrEnabledFromEnv,
	redirectAllowlistConfigIssue,
	redirectAllowlistFromConfig,
	reviewDcrRegistration,
	validateRedirectUri,
	type DcrPolicy,
	type DcrRejection,
	type DcrReview,
} from "@/services/mcp/dcr-policy";

const SEED = 0x5eed_1740;

/** Deterministic generator. Same seed, same stream, every run. */
function mulberry32(seed: number) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]", "[0:0:0:0:0:0:0:1]"];
const PORTS = [1, 80, 443, 3000, 6274, 19000, 65535];

function pick<T>(items: readonly T[], rnd: () => number): T {
	return items[Math.floor(rnd() * items.length)];
}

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
		client_name: "Property MCP client",
		redirect_uris: ["http://127.0.0.1:6274/callback"],
		token_endpoint_auth_method: "none",
		code_challenge_method: "S256",
		...overrides,
	};
}

function review(body: unknown, overrides: Partial<DcrPolicy> = {}, ip = "203.0.113.10", now = 1_000): DcrReview {
	const current = policy(overrides);
	return reviewDcrRegistration(
		body,
		current,
		createDcrRateLimiter(current.rateLimitMax, current.rateLimitWindowMs),
		ip,
		now,
	);
}

function rejection(result: DcrReview): DcrRejection {
	expect(result.ok).toBe(false);
	return result as DcrRejection;
}

const ABSOLUTE_MESSAGE = "Redirect URI must be an absolute http or https URL.";

describe("DCR redirect properties (fixed seed)", () => {
	test("reviewDcrRegistration rejects userinfo fragments and wildcards", () => {
		const rnd = mulberry32(SEED);
		const cases: Array<{ uri: string; description: string }> = [];
		for (let index = 0; index < 48; index += 1) {
			const scheme = index % 2 === 0 ? "http" : "https";
			const host = pick(LOOPBACK_HOSTS, rnd);
			const port = pick(PORTS, rnd);
			const base = `${scheme}://${host}:${port}/cb/${index}`;
			const kind = index % 3;
			if (kind === 0) {
				cases.push({ uri: `${base}#frag`, description: "Redirect URI must not include a fragment." });
			} else if (kind === 1) {
				cases.push({ uri: `${base}/*`, description: "Redirect URI must not include a wildcard." });
			} else {
				cases.push({
					uri: `${scheme}://user${index}@${host}:${port}/cb/${index}`,
					description: "Redirect URI must not include a username or password.",
				});
				cases.push({
					uri: `${scheme}://user${index}:pass@${host}:${port}/cb/${index}`,
					description: "Redirect URI must not include a username or password.",
				});
			}
		}

		expect(cases.length).toBeGreaterThanOrEqual(40);
		for (const { uri, description } of cases) {
			const issue = validateRedirectUri(uri, ["https://app.example/cb"]);
			expect(issue?.error).toBe("invalid_redirect_uri");
			expect(issue?.error_description).toBe(description);

			const result = rejection(review(registration({ redirect_uris: [uri] })));
			expect(result.status).toBe(400);
			expect(result.error).toBe("invalid_redirect_uri");
			expect(result.error_description).toBe(description);
		}
	});

	test("public http stays rejected when listed", () => {
		for (const uri of ["http://public.example/cb", "http://10.1.2.3/cb", "http://app.example:8080/cb"]) {
			// Listed, and still rejected: the allow-list is an https list.
			const issue = validateRedirectUri(uri, [uri, "https://app.example/cb"]);
			expect(issue?.error).toBe("invalid_redirect_uri");
			expect(issue?.error_description).toBe(
				"Redirect URI must use https, or http on a loopback address (localhost, 127.0.0.1, or [::1]).",
			);
			expect(canonicalAllowlistEntry(uri)).toBeNull();

			const result = rejection(
				review(registration({ redirect_uris: [uri] }), { redirectAllowlist: [uri, "https://app.example/cb"] }),
			);
			expect(result.status).toBe(400);
			expect(result.error).toBe("invalid_redirect_uri");
		}

		// A public http entry is dropped from a configured allow-list, never stored.
		expect(redirectAllowlistFromConfig("http://public.example/cb, https://app.example/cb")).toEqual([
			"https://app.example/cb",
		]);
		expect(
			redirectAllowlistConfigIssue("http://public.example/cb"),
		).toContain("https callbacks");
	});

	test("mcpDcrEnabledFromEnv is on only for exact true", () => {
		expect(mcpDcrEnabledFromEnv(undefined)).toBe(true);
		expect(mcpDcrEnabledFromEnv("true")).toBe(true);
		for (const value of [
			"",
			"TRUE",
			"True",
			" true",
			"true ",
			"true\n",
			"tru",
			"t",
			"1",
			"on",
			"yes",
			"false",
			"False",
			"false ",
			"0",
			"off",
			"enabled",
			"null",
			"undefined",
		]) {
			expect(mcpDcrEnabledFromEnv(value)).toBe(false);
		}
	});

	test("rate limiter blocks after the max", () => {
		const limiter = createDcrRateLimiter(3, 60_000);
		expect(limiter.take("198.51.100.7", 0)).toEqual({ ok: true });
		expect(limiter.take("198.51.100.7", 100)).toEqual({ ok: true });
		expect(limiter.take("198.51.100.7", 200)).toEqual({ ok: true });

		const blocked = limiter.take("198.51.100.7", 300);
		expect(blocked.ok).toBe(false);
		if (!blocked.ok) {
			expect(blocked.retry_after_seconds).toBeGreaterThanOrEqual(1);
			expect(blocked.retry_after_seconds).toBeLessThanOrEqual(60);
		}

		// A second address is not blocked by the first one.
		expect(limiter.take("198.51.100.8", 300)).toEqual({ ok: true });
		// The window rolls the bucket over.
		expect(limiter.take("198.51.100.7", 60_300)).toEqual({ ok: true });

		// The same rule through reviewDcrRegistration.
		const current = policy({ rateLimitMax: 1, rateLimitWindowMs: 1_000 });
		const reviewLimiter = createDcrRateLimiter(current.rateLimitMax, current.rateLimitWindowMs);
		expect(reviewDcrRegistration(registration(), current, reviewLimiter, "203.0.113.99", 0).ok).toBe(true);
		const throttled = rejection(reviewDcrRegistration(registration(), current, reviewLimiter, "203.0.113.99", 5));
		expect(throttled.status).toBe(429);
		expect(throttled.error).toBe("too_many_requests");
		expect(throttled.retry_after_seconds).toBeGreaterThanOrEqual(1);
	});

	test("fixed seed: every generated loopback callback is accepted and every mutation is rejected", () => {
		const rnd = mulberry32(SEED ^ 0x1234);
		const allow = ["https://app.example/cb"];
		const cases: Array<{ base: string; mutated: string; description: string }> = [];
		for (let index = 0; index < 48; index += 1) {
			const scheme = index % 2 === 0 ? "http" : "https";
			const host = pick(LOOPBACK_HOSTS, rnd);
			const port = pick(PORTS, rnd);
			const base = `${scheme}://${host}:${port}/prop/${index}`;
			const kind = index % 8;
			let mutated = base;
			let description = ABSOLUTE_MESSAGE;
			if (kind === 0) {
				mutated = `${base}#x`;
				description = "Redirect URI must not include a fragment.";
			} else if (kind === 1) {
				mutated = `${scheme}://${host}:${port}/prop/${index}*`;
				description = "Redirect URI must not include a wildcard.";
			} else if (kind === 2 || kind === 3) {
				mutated = kind === 2 ? `${scheme}://user@${host}:${port}/prop/${index}` : `${scheme}://u:p@${host}:${port}/prop/${index}`;
				description = "Redirect URI must not include a username or password.";
			} else if (kind === 4) {
				mutated = `${base}\\x`;
			} else if (kind === 5) {
				mutated = `${base} tail`;
			} else if (kind === 6) {
				mutated = `${base}\u0001`;
			} else {
				mutated = `${scheme}://${host}:0/prop/${index}`;
				description = "Redirect URI port is not allowed.";
			}
			cases.push({ base, mutated, description });
		}

		expect(cases.length).toBeGreaterThanOrEqual(40);
		for (const { base, mutated, description } of cases) {
			expect(validateRedirectUri(base, allow)).toBeNull();
			const issue = validateRedirectUri(mutated, allow);
			expect(issue?.error).toBe("invalid_redirect_uri");
			expect(issue?.error_description).toBe(description);
		}
	});
});

describe("review metadata edges", () => {
	test("requires a JSON object body and a string redirect list", () => {
		for (const body of [null, undefined, "body", 7, ["https://app.example/cb"]]) {
			const result = rejection(review(body));
			expect(result.error).toBe("invalid_client_metadata");
			expect(result.error_description).toBe("Registration request must be a JSON object.");
		}
		for (const redirect_uris of [undefined, [], "https://app.example/cb"]) {
			const result = rejection(review(registration({ redirect_uris })));
			expect(result.error).toBe("invalid_redirect_uri");
			expect(result.error_description).toBe("redirect_uris is required and must list at least one callback.");
		}
		const many = rejection(
			review(
				registration({
					redirect_uris: Array.from({ length: 11 }, (_, index) => `http://127.0.0.1:${1024 + index}/cb`),
				}),
			),
		);
		expect(many.error_description).toBe("redirect_uris lists too many callbacks.");

		const typed = rejection(review(registration({ redirect_uris: [1234] })));
		expect(typed.error_description).toBe("Each redirect URI must be a string.");
	});

	test("collapses duplicate callbacks and accepts null and blank method fields only as missing", () => {
		const duplicate = review(
			registration({
				redirect_uris: ["http://127.0.0.1:6274/cb", "http://127.0.0.1:6274/cb"],
			}),
		);
		expect(duplicate.ok).toBe(true);
		if (duplicate.ok) expect(duplicate.redirect_uris).toEqual(["http://127.0.0.1:6274/cb"]);

		for (const code_challenge_method of [null, ""]) {
			const result = rejection(review(registration({ code_challenge_method })));
			expect(result.error_description).toBe("code_challenge_method is required and must be S256.");
		}
		const other = rejection(review(registration({ code_challenge_method: "S384" })));
		expect(other.error_description).toBe("code_challenge_method must be S256.");

		for (const token_endpoint_auth_method of [null, ""]) {
			const result = rejection(review(registration({ token_endpoint_auth_method })));
			expect(result.error_description).toBe("token_endpoint_auth_method is required and must be none.");
		}
		const basic = rejection(review(registration({ token_endpoint_auth_method: "client_secret_post" })));
		expect(basic.error_description).toContain("must be none");
	});
});

describe("config, canonical entries, and discovery", () => {
	test("falls back to the defaults for out-of-range rate settings", () => {
		for (const raw of ["", "abc", "-1", "0", "1e3", "10.5", "999999999999999999999", "10001", " 10", "100000"]) {
			const built = dcrPolicyForConfig({
				MCP_DCR_ENABLED: true,
				MCP_DCR_RATE_LIMIT_MAX: raw,
			});
			expect(built.rateLimitMax).toBe(10);
		}
		for (const raw of ["", "abc", "-1", "0", "999", "86400001", "1e3", "10.5", "999999999999999999999", " 10"]) {
			const built = dcrPolicyForConfig({
				MCP_DCR_ENABLED: true,
				MCP_DCR_RATE_LIMIT_WINDOW_MS: raw,
			});
			expect(built.rateLimitWindowMs).toBe(60_000);
		}
		const edges = dcrPolicyForConfig({
			MCP_DCR_ENABLED: false,
			MCP_DCR_REDIRECT_ALLOWLIST: "https://app.example/cb,https://APP.example/cb, https://app.example/cb",
			MCP_DCR_RATE_LIMIT_MAX: "10000",
			MCP_DCR_RATE_LIMIT_WINDOW_MS: "86400000",
		});
		expect(edges.enabled).toBe(false);
		expect(edges.rateLimitMax).toBe(10_000);
		expect(edges.rateLimitWindowMs).toBe(86_400_000);
		// Host case and default ports canonicalize, duplicates collapse.
		expect(edges.redirectAllowlist).toEqual(["https://app.example/cb"]);
	});

	test("canonicalizes allow-list entries and reports bad configuration", () => {
		expect(canonicalAllowlistEntry("https://app.example/cb")).toBe("https://app.example/cb");
		expect(canonicalAllowlistEntry("https://APP.example/cb")).toBe("https://app.example/cb");
		expect(canonicalAllowlistEntry("https://app.example:443/cb?x=1")).toBe("https://app.example/cb?x=1");
		expect(canonicalAllowlistEntry("http://127.0.0.1:6274/cb")).toBe("http://127.0.0.1:6274/cb");
		expect(canonicalAllowlistEntry("https://")).toBeNull();
		expect(canonicalAllowlistEntry("https://[")).toBeNull();

		expect(redirectAllowlistConfigIssue(" , , ")).toBeNull();
		expect(redirectAllowlistConfigIssue("https://app.example/cb, javascript:alert(1)")).toContain(
			"MCP_DCR_REDIRECT_ALLOWLIST",
		);
		const tooLong = `https://app.example/${"a".repeat(8_001)}`;
		expect(redirectAllowlistConfigIssue(tooLong)).toBe("MCP_DCR_REDIRECT_ALLOWLIST is too long.");
		expect(redirectAllowlistFromConfig(undefined)).toEqual([]);
		expect(redirectAllowlistFromConfig("")).toEqual([]);
	});

	test("shaped rejects and discovery edge issuers", () => {
		expect(validateRedirectUri("https://app.example/cb" + "a".repeat(2048), [])?.error_description).toBe(
			"Redirect URI is too long.",
		);

		const base = "https://issuer.example.test";
		for (const issuer of ["https://issuer.example.test?x=1", "https://issuer.example.test#f", "https://issuer.example.test/*", "   "]) {
			const document = applyDcrDiscovery({ issuer: base }, true, issuer);
			expect(document.registration_endpoint).toBeUndefined();
		}
		expect(applyDcrDiscovery({}, true, "https://issuer.example.test///")).toEqual({
			registration_endpoint: "https://issuer.example.test/oauth/register",
		});
	});

	test("rate limiter resets, sweeps, and refuses when the bucket table is full", () => {
		const limiter = createDcrRateLimiter(1, 1_000);
		expect(limiter.take("a", 0)).toEqual({ ok: true });
		expect(limiter.take("a", 0).ok).toBe(false);
		limiter.reset();
		expect(limiter.take("a", 0)).toEqual({ ok: true });

		// A non-positive limit and window fall back to one of each.
		const strict = createDcrRateLimiter(0, 0);
		expect(strict.take("b", 0)).toEqual({ ok: true });
		expect(strict.take("b", 0).ok).toBe(false);

		const full = createDcrRateLimiter(5, 60_000);
		for (let index = 0; index < 4_096; index += 1) {
			expect(full.take(`ip-${index}`, 0).ok).toBe(true);
		}
		const overflow = full.take("ip-new", 0);
		expect(overflow.ok).toBe(false);
		if (!overflow.ok) expect(overflow.retry_after_seconds).toBe(60);
		// After the window the stale buckets are swept and the new key fits again.
		expect(full.take("ip-new", 61_000)).toEqual({ ok: true });
	});
});
