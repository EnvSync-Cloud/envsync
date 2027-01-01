import { afterEach, expect, spyOn, test } from "bun:test";

import { AccessController } from "@/controllers/access.controller";
import {
	allowPasswordReset,
	completeAtriumPasswordReset,
	PASSWORD_FORGOT_PATH,
	PASSWORD_RESET_BUCKET_LIMIT,
	PASSWORD_RESET_PATH,
	passwordResetBucketCountForTests,
	passwordResetCallerIp,
	requestAtriumPasswordReset,
	resetPasswordResetLimitsForTests,
} from "@/helpers/password-reset";
import { config } from "@/utils/env";

import { testRequest } from "../helpers/request";

const atrium = config.ATRIUM_INTERNAL_URL.replace(/\/$/, "");

afterEach(() => {
	resetPasswordResetLimitsForTests();
});

test("forgot password asks Atrium's public endpoint and returns one generic body", async () => {
	const seen: Array<{ url: string; body: string; authorization: string; forwarded: string }> = [];
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const headers = new Headers(init?.headers);
		seen.push({
			url: String(input),
			body: String(init?.body ?? ""),
			authorization: headers.get("authorization") ?? "",
			forwarded: headers.get("x-forwarded-for") ?? "",
		});
		return new Response(JSON.stringify({ status: "ok" }), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
	});
	try {
		await requestAtriumPasswordReset("ada@example.com", "203.0.113.10");
		const missing = await testRequest("/api/access/password/forgot", {
			method: "POST",
			headers: { "x-forwarded-for": "203.0.113.10" },
			body: { email: "missing@example.com" },
		});
		const present = await testRequest("/api/access/password/forgot", {
			method: "POST",
			headers: { "x-forwarded-for": "203.0.113.11" },
			body: { email: "ada@example.com" },
		});
		expect(missing.status).toBe(200);
		expect(present.status).toBe(200);
		const missingBody = await missing.json();
		const presentBody = await present.json();
		expect(missingBody).toEqual({ status: "ok" });
		expect(presentBody).toEqual(missingBody);
		expect(JSON.stringify(missingBody)).not.toContain("missing@example.com");
		expect(JSON.stringify(presentBody)).not.toContain("ada@example.com");
		expect(seen.every(call => call.url === `${atrium}${PASSWORD_FORGOT_PATH}`)).toBe(true);
		expect(seen.some(call => call.body.includes('"email":"missing@example.com"'))).toBe(true);
		expect(seen.some(call => call.body.includes('"username":"ada@example.com"'))).toBe(true);
		expect(seen.every(call => call.authorization === "")).toBe(true);
		expect(seen[0]?.forwarded).toBe("203.0.113.10");
		expect(AccessController.requestPasswordReset).toBeTypeOf("function");
	} finally {
		fetchSpy.mockRestore();
	}
});

test("a missing mailbox and a disabled mailer stay distinguishable from account existence", async () => {
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => {
		return new Response(
			JSON.stringify({ error: "mailer_disabled", error_description: "SMTP is not configured" }),
			{ status: 503, headers: { "Content-Type": "application/json" } },
		);
	});
	try {
		const response = await testRequest("/api/access/password/forgot", {
			method: "POST",
			headers: { "x-forwarded-for": "203.0.113.20" },
			body: { email: "ada@example.com" },
		});
		expect(response.status).toBe(503);
		const body = await response.json();
		expect(body.code).toBe("MAILER_DISABLED");
		expect(JSON.stringify(body)).not.toContain("ada@example.com");
		expect(JSON.stringify(body).toLowerCase()).not.toContain("not found");
		expect(JSON.stringify(body).toLowerCase()).not.toContain("exist");
	} finally {
		fetchSpy.mockRestore();
	}
});

test("the sixth reset request for one email is refused before Atrium is called", async () => {
	let calls = 0;
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => {
		calls += 1;
		return new Response(JSON.stringify({ status: "ok" }), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
	});
	try {
		for (let i = 0; i < 5; i += 1) {
			const response = await testRequest("/api/access/password/forgot", {
				method: "POST",
				headers: { "x-forwarded-for": "203.0.113.30" },
				body: { email: "Ada@Example.com" },
			});
			expect(response.status).toBe(200);
		}
		const blocked = await testRequest("/api/access/password/forgot", {
			method: "POST",
			headers: { "x-forwarded-for": "203.0.113.30" },
			body: { email: "ada@example.com" },
		});
		expect(blocked.status).toBe(429);
		expect((await blocked.json()).code).toBe("SLOW_DOWN");
		expect(calls).toBe(5);
	} finally {
		fetchSpy.mockRestore();
	}
});

test("reset forwards the token to Atrium and reports an invalid link without extra detail", async () => {
	const seen: string[] = [];
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		seen.push(String(init?.body ?? ""));
		expect(String(input)).toBe(`${atrium}${PASSWORD_RESET_PATH}`);
		return new Response(
			JSON.stringify({ error: "invalid_request", error_description: "Invalid or expired token" }),
			{ status: 400, headers: { "Content-Type": "application/json" } },
		);
	});
	try {
		await expect(
			completeAtriumPasswordReset("token-value", "correct-horse-1", "203.0.113.40"),
		).rejects.toMatchObject({ status: 400, code: "invalid_request" });
		const response = await testRequest("/api/access/password/reset", {
			method: "POST",
			headers: { "x-forwarded-for": "203.0.113.41" },
			body: { token: "aaaaaaaaaaaaaaaaaaaa", password: "correct-horse-1" },
		});
		expect(response.status).toBe(400);
		const body = await response.json();
		expect(body).toEqual({
			error: "That reset link is invalid or has expired.",
			code: "INVALID_TOKEN",
		});
		expect(seen[0]).toContain('"token":"token-value"');
		expect(seen[0]).not.toContain("grant_type");
	} finally {
		fetchSpy.mockRestore();
	}
});

test("reset keeps Atrium's password-policy sentence", async () => {
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => {
		return new Response(
			JSON.stringify({
				error: "invalid_password",
				error_description: "password must be at least 8 characters",
			}),
			{ status: 400, headers: { "Content-Type": "application/json" } },
		);
	});
	try {
		const response = await testRequest("/api/access/password/reset", {
			method: "POST",
			headers: { "x-forwarded-for": "203.0.113.50" },
			body: { token: "bbbbbbbbbbbbbbbbbbbb", password: "short" },
		});
		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({
			error: "password must be at least 8 characters",
			code: "INVALID_PASSWORD",
		});
	} finally {
		fetchSpy.mockRestore();
	}
});

test("an upstream 500 is a retryable failure, not an invalid token", async () => {
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => {
		return new Response("unavailable", { status: 500 });
	});
	try {
		const response = await testRequest("/api/access/password/reset", {
			method: "POST",
			headers: { "x-forwarded-for": "203.0.113.70" },
			body: { token: "dddddddddddddddddddd", password: "correct-horse-1" },
		});
		expect(response.status).toBe(502);
		expect(await response.json()).toEqual({
			error: "We couldn't update the password. Try again.",
			code: "PASSWORD_RESET_FAILED",
		});
	} finally {
		fetchSpy.mockRestore();
	}
});

test("a network failure while resetting is retryable", async () => {
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => {
		throw new Error("connect ECONNREFUSED");
	});
	try {
		const response = await testRequest("/api/access/password/reset", {
			method: "POST",
			body: { token: "eeeeeeeeeeeeeeeeeeee", password: "correct-horse-1" },
		});
		expect(response.status).toBe(502);
		expect((await response.json()).code).toBe("PASSWORD_RESET_FAILED");
	} finally {
		fetchSpy.mockRestore();
	}
});

test("a spoofed forwarding header does not bypass the per-address limit or reach Atrium", async () => {
	let calls = 0;
	let forwarded = "unset";
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
		calls += 1;
		forwarded = new Headers(init?.headers).get("x-forwarded-for") ?? "";
		return new Response(JSON.stringify({ status: "ok" }), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
	});
	try {
		for (let i = 0; i < 20; i += 1) {
			const response = await testRequest("/api/access/password/forgot", {
				method: "POST",
				headers: {
					"x-forwarded-for": `198.51.100.${i}`,
					"cf-connecting-ip": `203.0.113.${i}`,
				},
				body: { email: `person-${i}@example.com` },
			});
			expect(response.status).toBe(200);
		}
		const blocked = await testRequest("/api/access/password/forgot", {
			method: "POST",
			headers: { "x-forwarded-for": "198.51.100.200", "cf-connecting-ip": "203.0.113.200" },
			body: { email: "person-20@example.com" },
		});
		expect(blocked.status).toBe(429);
		expect((await blocked.json()).code).toBe("SLOW_DOWN");
		expect(calls).toBe(20);
		expect(forwarded).not.toContain("198.51.100");
		expect(forwarded).not.toContain("203.0.113");
	} finally {
		fetchSpy.mockRestore();
	}
});

test("forwarded addresses count only for a trusted peer", () => {
	const headers = {
		get(name: string) {
			if (name === "x-forwarded-for") return "198.51.100.4, 10.0.0.8";
			if (name === "cf-connecting-ip") return "203.0.113.9";
			return null;
		},
	};
	expect(passwordResetCallerIp(headers, "203.0.113.50")).toBe("203.0.113.50");
	expect(passwordResetCallerIp(headers, "10.1.1.1", "10.0.0.0/8")).toBe("198.51.100.4");
	expect(passwordResetCallerIp(headers, "::ffff:10.1.1.1", "10.0.0.0/8")).toBe("198.51.100.4");
	expect(passwordResetCallerIp({ get: () => "not-an-ip" }, "10.1.1.1", "10.0.0.0/8")).toBe("10.1.1.1");
	expect(passwordResetCallerIp({ get: (name) => name === "cf-connecting-ip" ? "198.51.100.7" : "" }, "10.1.1.1", "10.0.0.0/8")).toBe("198.51.100.7");
	expect(passwordResetCallerIp(headers, "")).toBe("");
});

test("expired reset buckets are dropped and active ones keep their count", () => {
	const start = 1_700_000_000_000;
	for (let i = 0; i < 40; i += 1) {
		expect(allowPasswordReset(`old:${i}`, 5, start)).toBe(true);
	}
	expect(passwordResetBucketCountForTests()).toBe(40);
	expect(allowPasswordReset("fresh", 5, start + 8 * 24 * 60 * 60 * 1000)).toBe(true);
	expect(passwordResetBucketCountForTests()).toBe(1);
	resetPasswordResetLimitsForTests();
	for (let i = 0; i < PASSWORD_RESET_BUCKET_LIMIT; i += 1) {
		expect(allowPasswordReset(`full:${i}`, 5, start)).toBe(true);
	}
	expect(allowPasswordReset("one-more", 5, start)).toBe(false);
	expect(allowPasswordReset("full:0", 1, start)).toBe(false);
	expect(passwordResetBucketCountForTests()).toBe(PASSWORD_RESET_BUCKET_LIMIT);
});

test("a successful reset returns ok and does not echo the token", async () => {
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => {
		return new Response(JSON.stringify({ status: "ok" }), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
	});
	try {
		const response = await testRequest("/api/access/password/reset", {
			method: "POST",
			headers: { "x-forwarded-for": "203.0.113.60" },
			body: { token: "cccccccccccccccccccc", password: "correct-horse-1" },
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ status: "ok" });
	} finally {
		fetchSpy.mockRestore();
	}
});
