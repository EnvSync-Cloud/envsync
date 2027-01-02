import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { resetAtriumManagementTokenForTests } from "@/helpers/atrium-management";
import * as identity from "@/helpers/identity";
import * as jwt from "@/helpers/jwt";
import {
	approveAtriumDevice,
	AtriumDeviceConsentError,
	parseDeviceLookup,
} from "@/helpers/atrium-device-consent";
import {
	resetDeviceApprovalForTests,
	useDeviceClockForTests,
	useDeviceDirectoryForTests,
	useDeviceRateLimitsForTests,
	type DevicePublicLookup,
} from "@/helpers/device-approval";
import type { DeviceDecisionInput, DeviceLookupView } from "@/helpers/atrium-device-consent";
import { config } from "@/utils/env";

import { testRequest } from "../helpers/request";

const ORIGIN = "http://localhost:8002";
const REDIRECT = "http://localhost:8002/auth";
const VERIFIER = "a".repeat(43);
const CODE = "test-token-user-ada";
const USER_CODE = "ABCD-EFGH";
const AGENT = "DeviceTest/1";

const pendingGrant = (): DeviceLookupView => ({
	user_code: USER_CODE,
	client_id: "envsync-cli",
	client_name: "EnvSync CLI",
	scopes: [
		{ name: "openid", label: "Sign in", description: "Know who you are", optional: false },
		{
			name: "token_vault",
			label: "Provide agent access to Token Vault",
			description: "Let this CLI read vault entries you approve.",
			optional: true,
		},
	],
	status: "pending",
	expires_at: "2099-01-02T00:00:00.000Z",
});

function cookieValue(headers: Headers, name: string): string {
	const lines = headers.getSetCookie?.() ?? [];
	const line = lines.find(item => item.startsWith(`${name}=`));
	return line?.split(";")[0]?.slice(name.length + 1) ?? "";
}

async function lookup(body: Record<string, unknown>, headers: Record<string, string> = {}) {
	return testRequest("/api/auth/device/lookup", {
		method: "POST",
		headers: {
			Origin: ORIGIN,
			"User-Agent": AGENT,
			...headers,
		},
		body,
	});
}

function unsignedJwt(payload: Record<string, unknown>): string {
	const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
	return `${part({ alg: "none" })}.${part(payload)}.sig`;
}

describe("device authorization", () => {
	const approvals: DeviceDecisionInput[] = [];
	const denials: DeviceDecisionInput[] = [];
	let grant = pendingGrant();
	let exchangeSpy: ReturnType<typeof spyOn> | undefined;
	let jwtSpy: ReturnType<typeof spyOn> | undefined;

	beforeEach(() => {
		exchangeSpy = spyOn(identity, "exchangeAuthorizationCode").mockResolvedValue({
			access_token: "user-access-token",
			refresh_token: "user-refresh-token",
			id_token: unsignedJwt({ sid: "atrium-session-1", email: "ada@example.com" }),
			expires_in: 900,
		});
		jwtSpy = spyOn(jwt, "verifyJWTToken").mockResolvedValue({
			sub: "user-ada",
			email: "ada@example.com",
		} as Awaited<ReturnType<typeof jwt.verifyJWTToken>>);
	});

	afterEach(async () => {
		exchangeSpy?.mockRestore();
		jwtSpy?.mockRestore();
		await resetDeviceApprovalForTests();
		resetAtriumManagementTokenForTests();
		approvals.length = 0;
		denials.length = 0;
		grant = pendingGrant();
	});

	function installDirectory() {
		useDeviceDirectoryForTests({
			lookup: async () => grant,
			approve: async input => {
				approvals.push(input);
				return { status: "approved", user_code: input.userCode, client_id: "envsync-cli", scopes: ["openid"] };
			},
			deny: async input => {
				denials.push(input);
				return { status: "denied", user_code: input.userCode, client_id: "envsync-cli" };
			},
		});
	}

	test("lookup drops device_code and other secrets", () => {
		const parsed = parseDeviceLookup(
			{
				user_code: USER_CODE,
				client_id: "envsync-cli",
				client_name: "EnvSync CLI",
				device_code: "secret-device-code",
				access_token: "secret-access",
				scopes: [
					{ name: "openid", label: "Sign in", description: "Who you are", optional: false },
					{ name: "not a scope", label: "nope", description: "", optional: true },
				],
				status: "pending",
				expires_at: "2099-01-02T00:00:00.000Z",
			},
			USER_CODE,
		);
		expect(parsed.scopes.map(scope => scope.name)).toEqual(["openid"]);
		expect(JSON.stringify(parsed)).not.toContain("secret-device-code");
		expect(JSON.stringify(parsed)).not.toContain("secret-access");
	});

	test("establishes a browser session from the login code and never returns tokens", async () => {
		installDirectory();
		const response = await lookup({
			user_code: "abcd efgh",
			code: CODE,
			code_verifier: VERIFIER,
			redirect_uri: REDIRECT,
			user_id: "attacker",
		});
		expect(response.status).toBe(400);
		const ok = await lookup({
			user_code: "abcd efgh",
			code: CODE,
			code_verifier: VERIFIER,
			redirect_uri: REDIRECT,
		});
		expect(ok.status).toBe(200);
		expect(ok.headers.get("Cache-Control")).toContain("no-store");
		const body = await ok.json<DevicePublicLookup>();
		expect(body.client_name).toBe("EnvSync CLI");
		expect(body.user_code).toBe(USER_CODE);
		expect(body.scopes.find(scope => scope.name === "token_vault")?.optional).toBe(true);
		expect(body.csrf_token.length).toBeGreaterThan(20);
		const text = JSON.stringify(body);
		expect(body.account.email).toBe("ada@example.com");
		expect(text).not.toContain("user-access-token");
		expect(text).not.toContain("user-refresh-token");
		expect(text).not.toContain("device_code");
		expect(text).not.toContain("user_id");
		const approval = cookieValue(ok.headers, "envsync_device_approval");
		expect(approval.length).toBeGreaterThan(20);
		expect(approval).not.toContain("user-access-token");
		expect(cookieValue(ok.headers, "envsync_device_csrf")).toBe(body.csrf_token);
	});

	test("approve uses the verified user, omits token_vault unless opted in, and consumes the session", async () => {
		installDirectory();
		const created = await lookup({
			user_code: USER_CODE,
			code: CODE,
			code_verifier: VERIFIER,
			redirect_uri: REDIRECT,
		});
		const view = await created.json<DevicePublicLookup>();
		const approval = cookieValue(created.headers, "envsync_device_approval");
		const headers = {
			Origin: ORIGIN,
			"User-Agent": AGENT,
			"X-CSRF-Token": view.csrf_token,
			Cookie: `envsync_device_approval=${approval}`,
		};
		const deniedScopes = await testRequest("/api/auth/device/decision", {
			method: "POST",
			headers,
			body: { user_code: USER_CODE, decision: "approve", optional_scopes: ["openid", "admin"] },
		});
		expect(deniedScopes.status).toBe(200);
		expect(approvals).toHaveLength(1);
		expect(approvals[0]?.userId).toBe("user-ada");
		expect(approvals[0]?.sessionId).toBe("atrium-session-1");
		expect(approvals[0]?.userId).not.toBe("attacker");
		expect(approvals[0]?.optionalScopes).toEqual([]);
		expect(approvals[0]?.accessToken).toBe("user-access-token");
		expect(JSON.stringify(await deniedScopes.json())).not.toContain("user-access-token");

		const again = await testRequest("/api/auth/device/decision", {
			method: "POST",
			headers,
			body: { user_code: USER_CODE, decision: "approve", optional_scopes: ["token_vault"] },
		});
		expect(again.status).toBe(409);
		expect(approvals).toHaveLength(1);
	});

	test("opt-in grants only token_vault and a second concurrent decision loses", async () => {
		installDirectory();
		const created = await lookup({
			user_code: USER_CODE,
			code: CODE,
			code_verifier: VERIFIER,
			redirect_uri: REDIRECT,
		});
		const view = await created.json<DevicePublicLookup>();
		const approval = cookieValue(created.headers, "envsync_device_approval");
		const headers = {
			Origin: ORIGIN,
			"User-Agent": AGENT,
			"X-CSRF-Token": view.csrf_token,
			Cookie: `envsync_device_approval=${approval}`,
		};
		const body = { user_code: USER_CODE, decision: "approve", optional_scopes: ["token_vault"] };
		const [first, second] = await Promise.all([
			testRequest("/api/auth/device/decision", { method: "POST", headers, body }),
			testRequest("/api/auth/device/decision", { method: "POST", headers, body }),
		]);
		const statuses = [first.status, second.status].sort();
		expect(statuses).toEqual([200, 409]);
		expect(approvals).toHaveLength(1);
		expect(approvals[0]?.optionalScopes).toEqual(["token_vault"]);
	});

	test("deny is explicit and does not approve", async () => {
		installDirectory();
		const created = await lookup({
			user_code: USER_CODE,
			code: CODE,
			code_verifier: VERIFIER,
			redirect_uri: REDIRECT,
		});
		const view = await created.json<DevicePublicLookup>();
		const response = await testRequest("/api/auth/device/decision", {
			method: "POST",
			headers: {
				Origin: ORIGIN,
				"User-Agent": AGENT,
				"X-CSRF-Token": view.csrf_token,
				Cookie: `envsync_device_approval=${cookieValue(created.headers, "envsync_device_approval")}`,
			},
			body: { user_code: USER_CODE, decision: "deny" },
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ status: "denied", user_code: USER_CODE });
		expect(approvals).toHaveLength(0);
		expect(denials).toHaveLength(1);
		expect(denials[0]?.optionalScopes).toEqual([]);
	});

	test("rejects a foreign origin, a missing login, a bad csrf, and an expired session", async () => {
		installDirectory();
		const foreign = await lookup(
			{ user_code: USER_CODE, code: CODE, code_verifier: VERIFIER, redirect_uri: REDIRECT },
			{ Origin: "https://evil.example" },
		);
		expect(foreign.status).toBe(403);

		const created = await lookup({
			user_code: USER_CODE,
			code: CODE,
			code_verifier: VERIFIER,
			redirect_uri: REDIRECT,
		});
		const view = await created.json<DevicePublicLookup>();
		const approval = cookieValue(created.headers, "envsync_device_approval");
		const missing = await testRequest("/api/auth/device/decision", {
			method: "POST",
			headers: { Origin: ORIGIN, "User-Agent": AGENT, "X-CSRF-Token": view.csrf_token },
			body: { user_code: USER_CODE, decision: "approve" },
		});
		expect(missing.status).toBe(401);
		const badCsrf = await testRequest("/api/auth/device/decision", {
			method: "POST",
			headers: {
				Origin: ORIGIN,
				"User-Agent": AGENT,
				"X-CSRF-Token": "not-the-token",
				Cookie: `envsync_device_approval=${approval}`,
			},
			body: { user_code: USER_CODE, decision: "approve" },
		});
		expect(badCsrf.status).toBe(403);
		expect(approvals).toHaveLength(0);

		useDeviceClockForTests(() => Date.parse("2099-06-01T00:00:00.000Z"));
		const expired = await testRequest("/api/auth/device/decision", {
			method: "POST",
			headers: {
				Origin: ORIGIN,
				"User-Agent": AGENT,
				"X-CSRF-Token": view.csrf_token,
				Cookie: `envsync_device_approval=${approval}`,
			},
			body: { user_code: USER_CODE, decision: "deny" },
		});
		expect(expired.status).toBe(401);
		expect(denials).toHaveLength(0);
	});

	test("maps an expired code and rate limits by IP", async () => {
		useDeviceDirectoryForTests({
			lookup: async () => {
				throw new AtriumDeviceConsentError(400, "expired_token");
			},
			approve: async () => ({}),
			deny: async () => ({}),
		});
		const expired = await lookup({
			user_code: USER_CODE,
			code: CODE,
			code_verifier: VERIFIER,
			redirect_uri: REDIRECT,
		});
		expect(expired.status).toBe(400);
		expect((await expired.json<{ code: string }>()).code).toBe("DEVICE_CODE_EXPIRED");
		expect(expired.headers.get("Cache-Control")).toContain("no-store");

		useDeviceRateLimitsForTests({ lookupIp: 1 });
		useDeviceDirectoryForTests({
			lookup: async () => grant,
			approve: async () => ({}),
			deny: async () => ({}),
		});
		const first = await lookup({
			user_code: USER_CODE,
			code: CODE,
			code_verifier: VERIFIER,
			redirect_uri: REDIRECT,
		});
		expect(first.status).toBe(200);
		const limited = await lookup({
			user_code: "WXYZ-QRST",
			code: CODE,
			code_verifier: VERIFIER,
			redirect_uri: REDIRECT,
		});
		expect(limited.status).toBe(429);
	});

	test("the confidential approve call is not the legacy devices/approve route", async () => {
		const original = globalThis.fetch;
		const calls: string[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
			calls.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
			const body = typeof init?.body === "string" ? init.body : "";
			if (url.endsWith("/oauth/token")) {
				return Response.json({ access_token: "mgmt-token-should-stay-server-side", expires_in: 3600 });
			}
			expect(body).not.toContain("device_code");
			expect(body).toContain("user-access");
			expect(init?.headers).toMatchObject({ Authorization: "Bearer mgmt-token-should-stay-server-side" });
			return Response.json({
				status: "approved",
				user_code: USER_CODE,
				client_id: "envsync-cli",
				scopes: ["openid", "token_vault"],
			});
		}) as typeof fetch;
		try {
			const result = await approveAtriumDevice({
				userCode: USER_CODE,
				userId: "user-ada",
				accessToken: "user-access",
				refreshToken: "user-refresh",
				sessionId: "sess-1",
				optionalScopes: ["token_vault"],
			});
			expect(result.status).toBe("approved");
			expect(calls).toContain("POST /oauth/token");
			expect(calls).toContain("POST /api/devices/consent/approve");
			expect(calls.some(call => call.includes("/api/devices/approve"))).toBe(false);
			expect(config.ATRIUM_INTERNAL_URL).toBe("http://localhost:8080");
		} finally {
			globalThis.fetch = original;
		}
	});
});
