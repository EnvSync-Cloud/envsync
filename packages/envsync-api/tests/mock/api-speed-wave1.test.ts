import { createHash } from "node:crypto";

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { enterpriseManagementModules } from "envsync-enterprise";
import { Hono } from "hono";

import { createApiApp } from "@/app/factory";
import {
	clearOpenApiSpecCacheForTests,
	getMemoizedOpenApiDocument,
	ifNoneMatchSatisfied,
	openApiCacheKey,
	openApiEtag,
	openApiSpecBuildCountForTests,
} from "@/app/openapi-cache";
import {
	honoRequestLoggerEnabled,
	mountHotPathResponseMiddleware,
	prettyJsonEnabled,
} from "@/app/response-middleware";
import { invalidateCache } from "@/helpers/cache";
import { CacheKeys } from "@/helpers/cache-keys";
import { CacheClient } from "@/libs/cache";
import { clearManagementModulesForTests, registerManagementModules } from "@/modules/load-modules";
import { CertificateService } from "@/services/certificate.service";
import { RoleService } from "@/services/role.service";
import { SystemCertificateProvisioningService } from "@/services/system-certificate-provisioning.service";
import { UserService } from "@/services/user.service";

const ORG_A = "org-a";
const ORG_B = "org-b";
const USER_A = "user-a";
const USER_B = "user-b";

describe("hot-path response middleware", () => {
	test("pretty JSON is on outside production and when ?pretty is set", () => {
		expect(prettyJsonEnabled("development", undefined)).toBe(true);
		expect(prettyJsonEnabled("test", undefined)).toBe(true);
		expect(prettyJsonEnabled("production", undefined)).toBe(false);
		expect(prettyJsonEnabled("production", "")).toBe(true);
		expect(prettyJsonEnabled("production", "1")).toBe(true);
		expect(prettyJsonEnabled("production", "true")).toBe(true);
		expect(prettyJsonEnabled("production", "0")).toBe(false);
		expect(prettyJsonEnabled("production", "false")).toBe(false);
		expect(prettyJsonEnabled("development", "0")).toBe(false);
		expect(prettyJsonEnabled("development", "no")).toBe(false);
		expect(honoRequestLoggerEnabled("production")).toBe(false);
		expect(honoRequestLoggerEnabled("development")).toBe(true);
	});

	test("production responses stay compact, skip X-Powered-By, and skip the hono logger", async () => {
		const app = new Hono();
		mountHotPathResponseMiddleware(app, "production");
		app.get("/ping", c => c.json({ ok: true, n: 1 }));

		const logs: unknown[][] = [];
		const original = console.log;
		console.log = (...args: unknown[]) => {
			logs.push(args);
		};
		try {
			const compact = await app.request("http://localhost/ping");
			expect(compact.status).toBe(200);
			expect(compact.headers.get("x-powered-by")).toBeNull();
			expect(await compact.text()).toBe('{"ok":true,"n":1}');

			const pretty = await app.request("http://localhost/ping?pretty=1");
			expect(await pretty.text()).toBe('{\n  "ok": true,\n  "n": 1\n}');

			const optedOut = await app.request("http://localhost/ping?pretty=0");
			expect(await optedOut.text()).toBe('{"ok":true,"n":1}');
		} finally {
			console.log = original;
		}

		expect(logs.some(args => args.some(part => String(part).includes("<--")))).toBe(false);
	});

	test("non-production pretty-prints by default and keeps the dev request logger", async () => {
		const logs: unknown[][] = [];
		const original = console.log;
		// hono/logger binds console.log when the middleware is created.
		console.log = (...args: unknown[]) => {
			logs.push(args);
		};
		try {
			const app = new Hono();
			mountHotPathResponseMiddleware(app, "development");
			app.get("/ping", c => c.json({ ok: true }));

			const res = await app.request("http://localhost/ping");
			expect(res.headers.get("x-powered-by")).toBeNull();
			expect(await res.text()).toBe('{\n  "ok": true\n}');
			const bare = await app.request("http://localhost/ping?pretty");
			expect(await bare.text()).toBe('{\n  "ok": true\n}');
		} finally {
			console.log = original;
		}

		expect(logs.some(args => args.some(part => String(part).includes("<--")))).toBe(true);
	});
});

describe("OpenAPI document cache", () => {
	// buildCount is process-global, and bun test runs every mock file in one process.
	// An earlier file's GET /openapi has to be cleared before this file asserts a count of 1.
	beforeEach(() => {
		clearOpenApiSpecCacheForTests();
	});

	afterEach(() => {
		clearOpenApiSpecCacheForTests();
	});

	test("memoizes one build per surface and version and honors If-None-Match", async () => {
		let builds = 0;
		const key = openApiCacheKey("core", "1.2.3", [
			{ method: "GET", path: "/openapi" },
			{ method: "GET", path: "/health" },
		]);
		const otherSurface = openApiCacheKey("management", "1.2.3", [
			{ method: "GET", path: "/openapi" },
		]);
		expect(key).not.toBe(otherSurface);
		expect(key.startsWith("core:1.2.3:")).toBe(true);

		const load = () =>
			getMemoizedOpenApiDocument(key, async () => {
				builds += 1;
				return { openapi: "3.0.0", info: { title: "EnvSync", version: "1.2.3" } };
			});

		const [first, second] = await Promise.all([load(), load()]);
		expect(builds).toBe(1);
		expect(openApiSpecBuildCountForTests()).toBe(1);
		expect(first).toBe(second);
		expect(first.etag).toBe(openApiEtag(first.body));
		expect(ifNoneMatchSatisfied(first.etag, first.etag)).toBe(true);
		expect(ifNoneMatchSatisfied(`W/${first.etag}`, first.etag)).toBe(true);
		expect(ifNoneMatchSatisfied(`"nope", ${first.etag}`, first.etag)).toBe(true);
		expect(ifNoneMatchSatisfied("*", first.etag)).toBe(true);
		expect(ifNoneMatchSatisfied('"nope"', first.etag)).toBe(false);
		expect(ifNoneMatchSatisfied(undefined, first.etag)).toBe(false);

		const again = await load();
		expect(builds).toBe(1);
		expect(again.body).toBe(first.body);
	});

	test("GET /openapi is generated once and answers 304", async () => {
		clearOpenApiSpecCacheForTests();
		const app = await createApiApp("core");

		const first = await app.request("http://localhost/openapi?pretty=0");
		expect(first.status).toBe(200);
		expect(first.headers.get("cache-control")).toBe("public, max-age=300");
		const etag = first.headers.get("etag");
		expect(etag).toBeTruthy();
		const body = await first.text();
		expect(etag).toBe(openApiEtag(body));
		expect(openApiSpecBuildCountForTests()).toBe(1);
		const spec = JSON.parse(body) as { paths?: Record<string, unknown> };
		expect(spec.paths).toBeTruthy();

		const second = await app.request("http://localhost/openapi?pretty=0");
		expect(second.status).toBe(200);
		expect(second.headers.get("etag")).toBe(etag);
		expect(await second.text()).toBe(body);
		expect(openApiSpecBuildCountForTests()).toBe(1);

		const notModified = await app.request("http://localhost/openapi", {
			headers: { "If-None-Match": etag! },
		});
		expect(notModified.status).toBe(304);
		expect(notModified.headers.get("etag")).toBe(etag);
		expect(notModified.headers.get("cache-control")).toBe("public, max-age=300");
		expect(await notModified.text()).toBe("");
		expect(openApiSpecBuildCountForTests()).toBe(1);

		const weak = await app.request("http://localhost/openapi", {
			headers: { "If-None-Match": `W/${etag}` },
		});
		expect(weak.status).toBe(304);

		const version = await app.request("http://localhost/version");
		expect(version.headers.get("x-powered-by")).toBeNull();
	});

	test("a later app still receives component schemas from the first generateSpecs", async () => {
		clearOpenApiSpecCacheForTests();
		const first = await createApiApp("core");
		const firstResponse = await first.request("http://localhost/openapi?pretty=0");
		expect(firstResponse.status).toBe(200);
		const firstSpec = JSON.parse(await firstResponse.text()) as {
			components?: { schemas?: Record<string, { properties?: Record<string, unknown> }> };
		};
		expect(firstSpec.components?.schemas?.SessionDevice?.properties).toHaveProperty(
			"approval_status",
		);

		clearOpenApiSpecCacheForTests();
		clearManagementModulesForTests();
		registerManagementModules(enterpriseManagementModules);
		try {
			const second = await createApiApp("core");
			const secondResponse = await second.request("http://localhost/openapi?pretty=0");
			expect(secondResponse.status).toBe(200);
			const secondSpec = JSON.parse(await secondResponse.text()) as {
				paths?: Record<string, unknown>;
				components?: { schemas?: Record<string, { properties?: Record<string, unknown> }> };
			};
			expect(
				Object.keys(secondSpec.paths ?? {}).some(path => path.startsWith("/api/v1/manage/")),
			).toBe(true);
			expect(secondSpec.components?.schemas?.SessionDevice?.properties).toHaveProperty(
				"approval_status",
			);
			expect(secondSpec.components?.schemas?.SessionDeviceList?.properties).toHaveProperty(
				"device_approval",
			);
		} finally {
			clearManagementModulesForTests();
		}
	});
});

describe("system member certificate existence cache", () => {
	afterEach(async () => {
		await invalidateCache(
			CacheKeys.systemMemberCertProvisioned(ORG_A, USER_A),
			CacheKeys.systemMemberCertProvisioned(ORG_A, USER_B),
			CacheKeys.systemMemberCertProvisioned(ORG_B, USER_A),
		);
	});

	test("a positive hit skips postgres and does not cache key material or other orgs", async () => {
		const calls: string[] = [];
		const lookup = spyOn(CertificateService, "getLatestActiveSystemMemberCert").mockImplementation(
			async (orgId: string, userId: string) => {
				calls.push(`${orgId}:${userId}`);
				return {
					id: `${orgId}-${userId}`,
					encrypted_key_pem: `pem-for-${orgId}-${userId}`,
				} as Awaited<ReturnType<typeof CertificateService.getLatestActiveSystemMemberCert>>;
			},
		);

		try {
			const first =
				await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
					USER_A,
					ORG_A,
					"role-1",
				);
			expect(first?.id).toBe(`${ORG_A}-${USER_A}`);

			const cached =
				await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
					USER_A,
					ORG_A,
					"role-1",
				);
			expect(cached).toBeUndefined();

			await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
				USER_B,
				ORG_A,
				"role-1",
			);
			await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
				USER_A,
				ORG_B,
				"role-1",
			);

			expect(calls).toEqual([`${ORG_A}:${USER_A}`, `${ORG_A}:${USER_B}`, `${ORG_B}:${USER_A}`]);
			expect(lookup).toHaveBeenCalledTimes(3);

			const stored = await CacheClient.get(CacheKeys.systemMemberCertProvisioned(ORG_A, USER_A));
			expect(stored).toBe("true");
			expect(stored).not.toContain("pem");
			expect(CacheKeys.systemMemberCertProvisioned(ORG_A, USER_A)).not.toBe(
				CacheKeys.systemMemberCertProvisioned(ORG_B, USER_A),
			);
			expect(CacheKeys.systemMemberCertProvisioned(ORG_A, USER_A)).toContain(ORG_A);
			expect(CacheKeys.systemMemberCertProvisioned(ORG_A, USER_A)).toContain(USER_A);
		} finally {
			lookup.mockRestore();
		}
	});

	test("a miss is not cached, and revocation drops only that org and user", async () => {
		const lookup = spyOn(CertificateService, "getLatestActiveSystemMemberCert").mockResolvedValue(
			undefined,
		);
		const user = spyOn(UserService, "getUser").mockRejectedValue(new Error("still provisioning"));
		const role = spyOn(RoleService, "getRole").mockResolvedValue(
			{} as Awaited<ReturnType<typeof RoleService.getRole>>,
		);
		const orgCA = spyOn(CertificateService, "getOrgCA").mockResolvedValue(
			{} as Awaited<ReturnType<typeof CertificateService.getOrgCA>>,
		);

		try {
			await expect(
				SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
					USER_A,
					ORG_A,
					"role-1",
				),
			).rejects.toThrow("still provisioning");
			await expect(
				SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
					USER_A,
					ORG_A,
					"role-1",
				),
			).rejects.toThrow("still provisioning");
			expect(lookup).toHaveBeenCalledTimes(2);
			expect(
				await CacheClient.get(CacheKeys.systemMemberCertProvisioned(ORG_A, USER_A)),
			).toBeNull();
		} finally {
			lookup.mockRestore();
			user.mockRestore();
			role.mockRestore();
			orgCA.mockRestore();
		}

		const positive = spyOn(CertificateService, "getLatestActiveSystemMemberCert").mockResolvedValue(
			{
				id: "cert-1",
				encrypted_key_pem: "ciphertext",
			} as Awaited<ReturnType<typeof CertificateService.getLatestActiveSystemMemberCert>>,
		);
		try {
			await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
				USER_A,
				ORG_A,
				"role-1",
			);
			await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
				USER_B,
				ORG_A,
				"role-1",
			);
			expect(positive).toHaveBeenCalledTimes(2);

			await invalidateCache(CacheKeys.systemMemberCertProvisioned(ORG_A, USER_A));
			await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
				USER_A,
				ORG_A,
				"role-1",
			);
			await SystemCertificateProvisioningService.ensureProvisionedForAuthenticatedUser(
				USER_B,
				ORG_A,
				"role-1",
			);
			expect(positive).toHaveBeenCalledTimes(3);
			expect(positive.mock.calls[2]?.[0]).toBe(ORG_A);
			expect(positive.mock.calls[2]?.[1]).toBe(USER_A);
		} finally {
			positive.mockRestore();
		}
	});
});

describe("openapi etag helper", () => {
	test("etag is a quoted sha256 of the body", () => {
		const body = '{"ok":true}';
		expect(openApiEtag(body)).toBe(`"${createHash("sha256").update(body).digest("hex")}"`);
	});
});
