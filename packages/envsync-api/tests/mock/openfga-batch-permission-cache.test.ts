import { beforeEach, describe, expect, test } from "bun:test";

import {
	executeOpenFgaBatch,
	OPENFGA_BATCH_UNSUPPORTED_TTL_MS,
	resetOpenFgaBatchSupportForTests,
	setOpenFgaBatchClockForTests,
	type OpenFgaCheckClient,
} from "@/libs/openfga/batch-check";
import {
	PERMISSION_CACHE_TTL_MS,
	invalidateOrgPermissions,
	invalidatePermissionTuples,
	peekPermission,
	permissionResultKey,
	resetPermissionCacheForTests,
	resolvePermissionChecks,
	setPermissionCacheClockForTests,
	type PermissionCheck,
} from "@/libs/openfga/permission-cache";
import { AuthorizationService } from "@/services/authorization.service";
import { resetFGA } from "../helpers/fga";

const ORG_RELATIONS = [
	"can_view",
	"can_edit",
	"have_api_access",
	"have_billing_options",
	"have_webhook_access",
	"admin",
	"master",
	"can_manage_roles",
	"can_manage_users",
	"can_manage_apps",
	"can_manage_api_keys",
	"can_manage_webhooks",
	"can_view_audit_logs",
	"can_manage_org_settings",
	"can_manage_invites",
] as const;

function orgChecks(userId: string, orgId: string): PermissionCheck[] {
	return ORG_RELATIONS.map(relation => ({
		user: `user:${userId}`,
		relation,
		object: `org:${orgId}`,
		orgId,
	}));
}

function allowMap(checks: PermissionCheck[], allowed: (check: PermissionCheck) => boolean): Map<string, boolean> {
	return new Map(checks.map(check => [permissionResultKey(check), allowed(check)]));
}

describe("OpenFGA batchCheck, singleflight, and permission cache", () => {
	beforeEach(() => {
		resetPermissionCacheForTests();
		resetOpenFgaBatchSupportForTests();
		resetFGA();
	});

	test("native batchCheck evaluates a 15-relation org bundle in one call", async () => {
		const checks = orgChecks("user-1", "org-1");
		let batchCalls = 0;
		let checkCalls = 0;
		const client: OpenFgaCheckClient = {
			batchCheck: async ({ checks: batch }) => {
				batchCalls += 1;
				expect(batch).toHaveLength(ORG_RELATIONS.length);
				expect(new Set(batch.map(item => item.correlationId)).size).toBe(batch.length);
				return {
					result: [...batch].reverse().map(item => ({
						allowed: item.relation === "can_view" || item.relation === "admin",
						correlationId: item.correlationId,
						request: item,
					})),
				};
			},
			check: async () => {
				checkCalls += 1;
				return { allowed: false };
			},
		};

		const direct = await executeOpenFgaBatch(checks, client);
		expect(batchCalls).toBe(1);
		expect(checkCalls).toBe(0);
		expect(direct.get("can_view:org:org-1")).toBe(true);
		expect(direct.get("can_edit:org:org-1")).toBe(false);
		expect(direct.get("admin:org:org-1")).toBe(true);

		resetPermissionCacheForTests();
		batchCalls = 0;
		const first = await resolvePermissionChecks(checks, missing => executeOpenFgaBatch(missing, client));
		const second = await resolvePermissionChecks(checks, missing => executeOpenFgaBatch(missing, client));
		expect(batchCalls).toBe(1);
		expect(checkCalls).toBe(0);
		expect(first.get("master:org:org-1")).toBe(false);
		expect(second.get("can_view:org:org-1")).toBe(true);
		expect(peekPermission(checks[0])).toBe(true);
	});

	test("falls back to individual checks when batchCheck is missing or the server returns 404", async () => {
		const checks = orgChecks("user-1", "org-1").slice(0, 3);
		let checkCalls = 0;
		const unsupported: OpenFgaCheckClient = {
			batchCheck: async () => {
				throw Object.assign(new Error("batch route not found"), { statusCode: 404 });
			},
			check: async ({ relation }) => {
				checkCalls += 1;
				return { allowed: relation === "can_view" };
			},
		};

		const first = await executeOpenFgaBatch(checks, unsupported);
		expect(first.get("can_view:org:org-1")).toBe(true);
		expect(checkCalls).toBe(3);

		checkCalls = 0;
		const second = await executeOpenFgaBatch(checks, unsupported);
		expect(second.get("can_edit:org:org-1")).toBe(false);
		expect(checkCalls).toBe(3);

		resetOpenFgaBatchSupportForTests();
		let batchCalls = 0;
		checkCalls = 0;
		const missingMethod: OpenFgaCheckClient = {
			check: async () => {
				checkCalls += 1;
				return { allowed: true };
			},
		};
		await executeOpenFgaBatch(checks, missingMethod);
		expect(batchCalls).toBe(0);
		expect(checkCalls).toBe(3);
	});

	test("retries only the batch item that failed and keeps the other results", async () => {
		let checked: string[] = [];
		const client: OpenFgaCheckClient = {
			batchCheck: async () => ({
				result: [
					{
						allowed: true,
						correlationId: "c0",
						request: { relation: "can_view", object: "org:org-1" },
					},
					{
						allowed: false,
						correlationId: "c1",
						request: { relation: "can_edit", object: "org:org-1" },
						error: new Error("tuple evaluation failed"),
					},
				],
			}),
			check: async ({ relation }) => {
				checked.push(relation);
				return { allowed: relation === "can_edit" };
			},
		};

		const results = await executeOpenFgaBatch(
			[
				{ user: "user:user-1", relation: "can_view", object: "org:org-1", orgId: "org-1" },
				{ user: "user:user-1", relation: "can_edit", object: "org:org-1", orgId: "org-1" },
			],
			client,
		);
		expect(checked).toEqual(["can_edit"]);
		expect(results.get("can_view:org:org-1")).toBe(true);
		expect(results.get("can_edit:org:org-1")).toBe(true);
	});

	test("denies only the item whose single-check retry also fails", async () => {
		const client: OpenFgaCheckClient = {
			batchCheck: async () => ({
				result: [
					{
						allowed: true,
						correlationId: "c0",
						request: { relation: "can_view", object: "org:org-1" },
					},
					{
						correlationId: "c1",
						request: { relation: "can_edit", object: "org:org-1" },
						error: new Error("tuple evaluation failed"),
					},
				],
			}),
			check: async () => {
				throw new Error("check transport failed");
			},
		};

		const results = await executeOpenFgaBatch(
			[
				{ user: "user:user-1", relation: "can_view", object: "org:org-1", orgId: "org-1" },
				{ user: "user:user-1", relation: "can_edit", object: "org:org-1", orgId: "org-1" },
			],
			client,
		);
		expect(results.get("can_view:org:org-1")).toBe(true);
		expect(results.get("can_edit:org:org-1")).toBe(false);
	});

	test("a transient batch failure is not latched as unsupported", async () => {
		let batchCalls = 0;
		let checkCalls = 0;
		const checks = orgChecks("user-1", "org-1").slice(0, 2);
		const client: OpenFgaCheckClient = {
			batchCheck: async () => {
				batchCalls += 1;
				throw Object.assign(new Error("not implemented"), { statusCode: 503 });
			},
			check: async () => {
				checkCalls += 1;
				return { allowed: true };
			},
		};

		await expect(executeOpenFgaBatch(checks, client)).rejects.toThrow("not implemented");
		await expect(executeOpenFgaBatch(checks, client)).rejects.toThrow("not implemented");
		expect(batchCalls).toBe(2);
		expect(checkCalls).toBe(0);
	});

	test("an unsupported batch route is retried after the fallback TTL", async () => {
		let clock = 10_000;
		setOpenFgaBatchClockForTests(() => clock);
		let batchCalls = 0;
		const checks = orgChecks("user-1", "org-1").slice(0, 1);
		const client: OpenFgaCheckClient = {
			batchCheck: async () => {
				batchCalls += 1;
				if (batchCalls === 1) {
					throw Object.assign(new Error("batch route not found"), { statusCode: 404 });
				}
				return {
					result: [{
						allowed: true,
						correlationId: "c0",
						request: { relation: "can_view", object: "org:org-1" },
					}],
				};
			},
			check: async () => ({ allowed: false }),
		};

		const first = await executeOpenFgaBatch(checks, client);
		expect(first.get("can_view:org:org-1")).toBe(false);
		expect(batchCalls).toBe(1);

		const second = await executeOpenFgaBatch(checks, client);
		expect(second.get("can_view:org:org-1")).toBe(false);
		expect(batchCalls).toBe(1);

		clock += OPENFGA_BATCH_UNSUPPORTED_TTL_MS + 1;
		const third = await executeOpenFgaBatch(checks, client);
		expect(batchCalls).toBe(2);
		expect(third.get("can_view:org:org-1")).toBe(true);
	});

	test("singleflight coalesces identical checks and keeps different orgs apart", async () => {
		let release!: () => void;
		const gate = new Promise<void>(resolve => {
			release = resolve;
		});
		let calls = 0;
		const load = async (missing: PermissionCheck[]) => {
			calls += 1;
			await gate;
			return allowMap(missing, () => true);
		};
		const orgA = { user: "user:same", relation: "can_view", object: "org:a", orgId: "a" };
		const orgB = { user: "user:same", relation: "can_view", object: "org:b", orgId: "b" };

		const first = resolvePermissionChecks([orgA], load);
		const second = resolvePermissionChecks([orgA], load);
		const otherOrg = resolvePermissionChecks([orgB], load);
		await Promise.resolve();
		expect(calls).toBe(2);
		release();

		expect((await first).get("can_view:org:a")).toBe(true);
		expect((await second).get("can_view:org:a")).toBe(true);
		expect((await otherOrg).get("can_view:org:b")).toBe(true);
		expect(calls).toBe(2);
	});

	test("tuple write and delete drop the subject immediately and leave other orgs cached", async () => {
		const allowed = { user: "user:user-1", relation: "can_view", object: "org:org-1", orgId: "org-1" };
		const other = { user: "user:user-2", relation: "can_view", object: "org:org-2", orgId: "org-2" };
		await resolvePermissionChecks([allowed, other], async missing => allowMap(missing, () => true));
		expect(peekPermission(allowed)).toBe(true);
		expect(peekPermission(other)).toBe(true);

		invalidatePermissionTuples([{ user: "user:user-1", relation: "can_view", object: "org:org-1" }]);

		expect(peekPermission(allowed)).toBeUndefined();
		expect(peekPermission(other)).toBe(true);
	});

	test("an in-flight allow is not stored after a revocation", async () => {
		let release!: () => void;
		const gate = new Promise<void>(resolve => {
			release = resolve;
		});
		const check = { user: "user:user-1", relation: "can_view", object: "org:org-1", orgId: "org-1" };
		const pending = resolvePermissionChecks([check], async missing => {
			await gate;
			return allowMap(missing, () => true);
		});
		await Promise.resolve();
		invalidateOrgPermissions("org-1");
		release();
		expect((await pending).get("can_view:org:org-1")).toBe(true);
		expect(peekPermission(check)).toBeUndefined();
	});

	test("short TTL expires a cached allow", async () => {
		let clock = 1_000;
		setPermissionCacheClockForTests(() => clock);
		const check = { user: "user:user-1", relation: "can_edit", object: "app:app-1", orgId: "org-1" };
		await resolvePermissionChecks([check], async missing => allowMap(missing, () => true));
		expect(peekPermission(check)).toBe(true);
		clock += PERMISSION_CACHE_TTL_MS + 1;
		expect(peekPermission(check)).toBeUndefined();
	});

	test("role removal and team membership removal invalidate before the TTL", async () => {
		const member = { user: "user:user-1", relation: "can_view", object: "org:org-1", orgId: "org-1" };
		const teammate = { user: "user:user-2", relation: "can_view", object: "org:org-1", orgId: "org-1" };
		await resolvePermissionChecks([member, teammate], async missing => allowMap(missing, () => true));

		await AuthorizationService.removeTeamMember("team-1", "user-1");
		expect(peekPermission(member)).toBeUndefined();
		expect(peekPermission(teammate)).toBe(true);

		await resolvePermissionChecks([member], async missing => allowMap(missing, () => true));
		expect(peekPermission(member)).toBe(true);
		await AuthorizationService.removeUserOrgPermissions("user-1", "org-1");
		expect(peekPermission(member)).toBeUndefined();
		expect(peekPermission(teammate)).toBeUndefined();
	});
});
