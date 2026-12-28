import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { resetAtriumManagementTokenForTests } from "@/helpers/atrium-management";
import { approveDeviceGrant } from "@/helpers/atrium-device-grant";
import { AppError } from "@/libs/errors";
import * as logger from "@/libs/logger";
import { config } from "@/utils/env";

const originalFetch = globalThis.fetch.bind(globalThis);

type RecordedCall = { url: string; method: string; body: string };

function requestUrl(input: RequestInfo | URL): string {
	if (typeof input === "string") return input;
	if (input instanceof URL) return input.href;
	return input.url;
}

describe("approveDeviceGrant", () => {
	const calls: RecordedCall[] = [];
	const logLines: string[] = [];
	let approveStatus = 200;
	let tokenStatus = 200;
	let rejectApprove = false;
	let logSpy: ReturnType<typeof spyOn>;

	beforeEach(() => {
		calls.length = 0;
		logLines.length = 0;
		approveStatus = 200;
		tokenStatus = 200;
		rejectApprove = false;
		resetAtriumManagementTokenForTests();
		logSpy = spyOn(logger, "default").mockImplementation((msg: unknown) => {
			if (typeof msg === "string") logLines.push(msg);
			return undefined as never;
		});
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = requestUrl(input);
			const method = (init?.method ?? "GET").toUpperCase();
			const body = typeof init?.body === "string" ? init.body : "";
			calls.push({ url, method, body });
			const path = new URL(url).pathname;
			if (path === "/oauth/token") {
				if (tokenStatus !== 200) {
					return new Response("token failed with client_secret=super-secret", { status: tokenStatus });
				}
				return Response.json({ access_token: "fixture-mgmt-token", expires_in: 3600 });
			}
			if (path === "/api/devices/approve" && method === "POST") {
				if (rejectApprove) throw new Error("ECONNREFUSED secret-body");
				return new Response(approveStatus === 200 ? `{"status":"approved"}` : `{"error":"not_found"}`, {
					status: approveStatus,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(`missing ${path}`, { status: 404 });
		}) as typeof fetch;
	});

	afterEach(() => {
		globalThis.fetch = originalFetch;
		logSpy.mockRestore();
		resetAtriumManagementTokenForTests();
	});

	test("POSTs user_code and user_id to Atrium /api/devices/approve only", async () => {
		const ok = await approveDeviceGrant("WDJB-MJHT", "user-ada");
		expect(ok).toBe(true);
		const approveCalls = calls.filter(call => new URL(call.url).pathname.startsWith("/api/"));
		expect(approveCalls).toHaveLength(1);
		expect(approveCalls[0]?.method).toBe("POST");
		expect(approveCalls[0]?.url).toBe(`${config.ATRIUM_INTERNAL_URL.replace(/\/$/, "")}/api/devices/approve`);
		expect(JSON.parse(approveCalls[0]?.body ?? "{}")).toEqual({
			user_code: "WDJB-MJHT",
			user_id: "user-ada",
		});
		expect(approveCalls.some(call => new URL(call.url).pathname === "/api/device")).toBe(false);
		expect(logLines).toEqual([]);
	});

	test("throws and does not swallow a non-2xx without calling a fallback path", async () => {
		approveStatus = 404;
		await expect(approveDeviceGrant("WDJB-MJHT", "user-ada")).rejects.toMatchObject({
			statusCode: 502,
			code: "ATRIUM_DEVICE_APPROVE_FAILED",
		});
		const apiPaths = calls
			.filter(call => new URL(call.url).pathname.startsWith("/api/"))
			.map(call => new URL(call.url).pathname);
		expect(apiPaths).toEqual(["/api/devices/approve"]);
		expect(logLines).toEqual(["Atrium device approve failed: POST /api/devices/approve category=approve status=404"]);
	});

	test("throws and logs a bounded token failure when the token request is 500", async () => {
		tokenStatus = 500;
		await expect(approveDeviceGrant("WDJB-MJHT", "user-ada")).rejects.toBeInstanceOf(AppError);
		expect(logLines).toEqual([
			"Atrium device approve failed: POST /api/devices/approve category=management_token status=500",
		]);
		expect(logLines.join("\n")).not.toContain("token failed");
		expect(logLines.join("\n")).not.toContain("super-secret");
		expect(logLines.join("\n")).not.toContain("client_secret");
	});

	test("throws and logs a bounded failure when fetch rejects", async () => {
		rejectApprove = true;
		await expect(approveDeviceGrant("WDJB-MJHT", "user-ada")).rejects.toMatchObject({
			code: "ATRIUM_DEVICE_APPROVE_FAILED",
		});
		expect(logLines).toEqual(["Atrium device approve failed: POST /api/devices/approve category=request_failed"]);
		expect(logLines.join("\n")).not.toContain("ECONNREFUSED");
		expect(logLines.join("\n")).not.toContain("secret-body");
	});

	test("returns false when user_code or user_id is missing", async () => {
		expect(await approveDeviceGrant("", "user-ada")).toBe(false);
		expect(await approveDeviceGrant("WDJB-MJHT", "")).toBe(false);
		expect(calls).toHaveLength(0);
		expect(logLines).toEqual([]);
	});
});
