import { describe, expect, test } from "bun:test";

import {
	applyDcrDiscovery,
	createDcrRateLimiter,
	reviewDcrRegistration,
	type DcrPolicy,
	type DcrRejection,
} from "@/services/mcp/dcr-policy";

const NOW = 1_000;

function policy(overrides: Partial<DcrPolicy> = {}): DcrPolicy {
	return {
		enabled: true,
		redirectAllowlist: [],
		rateLimitMax: 10,
		rateLimitWindowMs: 60_000,
		...overrides,
	};
}

function registration(overrides: Record<string, unknown> = {}) {
	return {
		client_name: "Edge-case MCP client",
		redirect_uris: ["http://127.0.0.1:6274/callback"],
		token_endpoint_auth_method: "none",
		code_challenge_method: "S256",
		...overrides,
	};
}

function review(body: unknown) {
	const current = policy();
	return reviewDcrRegistration(
		body,
		current,
		createDcrRateLimiter(current.rateLimitMax, current.rateLimitWindowMs),
		"203.0.113.10",
		NOW,
	);
}

function rejection(result: { ok: boolean }): DcrRejection {
	expect(result.ok).toBe(false);
	return result as DcrRejection;
}

describe("DCR registration edges", () => {
	test("registration rejects length port and shape", () => {
		const longUri = `http://127.0.0.1:6274/${"a".repeat(2_048)}`;
		expect(longUri.length).toBeGreaterThan(2_048);
		const tooLong = rejection(review(registration({ redirect_uris: [longUri] })));
		expect(tooLong.status).toBe(400);
		expect(tooLong.error).toBe("invalid_redirect_uri");
		expect(tooLong.error_description).toBe("Redirect URI is too long.");

		const portZero = rejection(review(registration({ redirect_uris: ["http://127.0.0.1:0/cb"] })));
		expect(portZero.status).toBe(400);
		expect(portZero.error).toBe("invalid_redirect_uri");
		expect(portZero.error_description).toBe("Redirect URI port is not allowed.");

		for (const body of ["not an object", 42, null, undefined, ["http://127.0.0.1:6274/callback"]]) {
			const notObject = rejection(review(body));
			expect(notObject.status).toBe(400);
			expect(notObject.error).toBe("invalid_client_metadata");
			expect(notObject.error_description).toBe("Registration request must be a JSON object.");
		}

		for (const redirect_uris of [[], undefined, "http://127.0.0.1:6274/callback"]) {
			const empty = rejection(review(registration({ redirect_uris })));
			expect(empty.status).toBe(400);
			expect(empty.error).toBe("invalid_redirect_uri");
			expect(empty.error_description).toBe(
				"redirect_uris is required and must list at least one callback.",
			);
		}

		const eleven = Array.from(
			{ length: 11 },
			(_, index) => `http://127.0.0.1:${6200 + index}/cb`,
		);
		const tooMany = rejection(review(registration({ redirect_uris: eleven })));
		expect(tooMany.status).toBe(400);
		expect(tooMany.error).toBe("invalid_redirect_uri");
		expect(tooMany.error_description).toBe("redirect_uris lists too many callbacks.");

		for (const entry of [42, null, { uri: "http://127.0.0.1:6274/cb" }]) {
			const nonString = rejection(review(registration({ redirect_uris: [entry] })));
			expect(nonString.status).toBe(400);
			expect(nonString.error).toBe("invalid_redirect_uri");
			expect(nonString.error_description).toBe("Each redirect URI must be a string.");
		}
	});

	test("rate limiter caps the bucket map", () => {
		const windowMs = 60_000;
		const max = 2;
		const limiter = createDcrRateLimiter(max, windowMs);

		// A reset drops every bucket.
		expect(limiter.take("203.0.113.1", 0).ok).toBe(true);
		expect(limiter.take("203.0.113.1", 1).ok).toBe(true);
		expect(limiter.take("203.0.113.1", 2).ok).toBe(false);
		limiter.reset();
		expect(limiter.take("203.0.113.1", 3).ok).toBe(true);

		// A new window resets the count on a fixed clock, without sleeping.
		const perWindow = createDcrRateLimiter(1, 1_000);
		expect(perWindow.take("203.0.113.2", 0).ok).toBe(true);
		expect(perWindow.take("203.0.113.2", 999).ok).toBe(false);
		expect(perWindow.take("203.0.113.2", 1_000).ok).toBe(true);

		// 4095 keys from t=0 plus one key still inside the window fill the map.
		const capped = createDcrRateLimiter(1, windowMs);
		for (let index = 0; index < 4_095; index += 1) {
			expect(capped.take(`old-${index}`, 0).ok).toBe(true);
		}
		expect(capped.take("fresh", 30_000).ok).toBe(true);
		const blocked = capped.take("overflow", 30_000);
		expect(blocked.ok).toBe(false);
		if (!blocked.ok) {
			expect(blocked.retry_after_seconds).toBe(Math.ceil(windowMs / 1_000));
		}

		// At the window only the t=0 buckets expire. fresh stays limited.
		expect(capped.take("overflow", windowMs).ok).toBe(true);
		expect(capped.take("fresh", windowMs).ok).toBe(false);
		expect(capped.take("old-0", windowMs).ok).toBe(true);

		// reviewDcrRegistration surfaces the cap as too_many_requests.
		const current = policy({ rateLimitMax: max, rateLimitWindowMs: windowMs });
		const reviewLimiter = createDcrRateLimiter(max, windowMs);
		for (let index = 0; index < 4_096; index += 1) {
			expect(reviewLimiter.take(`ip-${index}`, 0).ok).toBe(true);
		}
		const rejected = rejection(
			reviewDcrRegistration(registration(), current, reviewLimiter, "ip-overflow", 0),
		);
		expect(rejected.status).toBe(429);
		expect(rejected.error).toBe("too_many_requests");
		expect(rejected.error_description).toBe(
			"Too many registration attempts from this address. Try again later.",
		);
		expect(rejected.retry_after_seconds).toBe(Math.ceil(windowMs / 1_000));
	});

	test("bad issuer omits registration endpoint", () => {
		const document: Record<string, unknown> = {
			issuer: "https://issuer.example.test",
			authorization_endpoint: "https://issuer.example.test/oauth/authorize",
			registration_endpoint: "https://issuer.example.test/oauth/register",
		};
		const snapshot = structuredClone(document);

		for (const issuer of [
			"https://issuer.example.test?tenant=1",
			"https://issuer.example.test#fragment",
			"https://*.example.test",
			"https://issuer.example.test/path?query=#*",
			"",
			"   ",
		]) {
			const next = applyDcrDiscovery(document, true, issuer);
			expect("registration_endpoint" in next).toBe(false);
			expect(next.registration_endpoint).toBeUndefined();
			expect(next.issuer).toBe(document.issuer);
			expect(document).toEqual(snapshot);
		}

		// A well-formed issuer gets the endpoint, and the input stays untouched.
		const good = applyDcrDiscovery(document, true, "https://issuer.example.test/");
		expect(good.registration_endpoint).toBe("https://issuer.example.test/oauth/register");
		expect(document).toEqual(snapshot);

		// DCR off drops an upstream endpoint and still does not mutate the input.
		const off = applyDcrDiscovery(document, false, "https://issuer.example.test");
		expect("registration_endpoint" in off).toBe(false);
		expect(document).toEqual(snapshot);
	});
});
