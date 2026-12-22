import { afterEach, describe, expect, test } from "bun:test";

import { EditionPolicyService } from "@/services/edition-policy.service";
import { PlanService } from "@/services/plan.service";
import {
	classifyIdentitySync,
	desiredTraitsForTenant,
	parseFlagsmithBackfillArgs,
	planForBackfillGrant,
	runFlagsmithTenantBackfill,
	type FlagsmithBackfillStore,
	type TenantBackfillRow,
} from "@/services/flagsmith-tenant-backfill";
import { desiredDocumentForTenant, templateDocumentForPlan } from "@/services/flagsmith-plan-segments";
import { exceptionsAgainstPlan, type EntitlementDocument } from "@/services/hosted-entitlement";

const plusOrg: TenantBackfillRow = {
	id: "org-plus",
	slug: "acme",
	name: "Acme",
	plan: "plus",
	features: ["oidc", "saml", "rotation", "integrations"],
	overlay_features: [],
	source: "billing",
};

function memoryStore(initial: Map<string, { document: EntitlementDocument; traits: Record<string, string> }>): FlagsmithBackfillStore & {
	writes: number;
} {
	const writes = { count: 0 };
	return {
		get writes() {
			return writes.count;
		},
		snapshot: async orgId => initial.get(orgId) ?? null,
		write: async (orgId, document, traits) => {
			writes.count += 1;
			initial.set(orgId, { document, traits });
		},
	};
}

describe("parseFlagsmithBackfillArgs", () => {
	test("defaults to dry-run", () => {
		const parsed = parseFlagsmithBackfillArgs([]);
		expect(parsed.ok).toBe(true);
		if (parsed.ok) {
			expect(parsed.options.dryRun).toBe(true);
			expect(parsed.options.batchSize).toBe(25);
			expect(parsed.options.orgId).toBeNull();
		}
	});

	test("parses --org-id, --apply, and rate limit", () => {
		const parsed = parseFlagsmithBackfillArgs(["--apply", "--org-id", "org-1", "--rps", "5", "--batch-size", "10"]);
		expect(parsed.ok).toBe(true);
		if (parsed.ok) {
			expect(parsed.options.dryRun).toBe(false);
			expect(parsed.options.orgId).toBe("org-1");
			expect(parsed.options.batchSize).toBe(10);
			expect(parsed.options.delayMs).toBe(200);
		}
	});

	test("rejects dry-run together with apply", () => {
		const parsed = parseFlagsmithBackfillArgs(["--dry-run", "--apply"]);
		expect(parsed.ok).toBe(false);
	});
});

describe("runFlagsmithTenantBackfill", () => {
	test("dry-run does not write and counts creates", async () => {
		const store = memoryStore(new Map());
		const result = await runFlagsmithTenantBackfill(
			{ dryRun: true, batchSize: 25, delayMs: 0, orgId: null, afterOrgId: null },
			{
				store,
				listTenants: async () => [plusOrg],
				sleep: async () => undefined,
			},
		);
		expect(result.exitCode).toBe(0);
		expect(result.summary.created).toBe(1);
		expect(result.summary.updated).toBe(0);
		expect(store.writes).toBe(0);
		expect(result.lines.some(line => line.includes("Pro Plan"))).toBe(true);
	});

	test("apply is idempotent on a second run", async () => {
		const store = memoryStore(new Map());
		const options = { dryRun: false, batchSize: 25, delayMs: 0, orgId: null, afterOrgId: null };
		const hooks = {
			store,
			listTenants: async () => [plusOrg],
			sleep: async () => undefined,
		};
		const first = await runFlagsmithTenantBackfill(options, hooks);
		expect(first.summary.created).toBe(1);
		expect(store.writes).toBe(1);
		const second = await runFlagsmithTenantBackfill(options, hooks);
		expect(second.summary.unchanged).toBe(1);
		expect(second.summary.created).toBe(0);
		expect(store.writes).toBe(1);
	});

	test("updates when the stored plan trait drifted", async () => {
		const desired = desiredDocumentForTenant({ plan: "plus", features: plusOrg.features ?? [] });
		const store = memoryStore(
			new Map([
				[
					plusOrg.id,
					{
						document: desired,
						traits: { org_id: plusOrg.id, plan: "developer", org_slug: plusOrg.slug, org_name: plusOrg.name },
					},
				],
			]),
		);
		const result = await runFlagsmithTenantBackfill(
			{ dryRun: false, batchSize: 25, delayMs: 0, orgId: "org-plus", afterOrgId: null },
			{
				store,
				listTenants: async () => [plusOrg],
				sleep: async () => undefined,
			},
		);
		expect(result.summary.updated).toBe(1);
		expect(store.writes).toBe(1);
	});

	test("keeps a stored max_members cap and stays unchanged on a second run", async () => {
		const catalog = desiredDocumentForTenant({ plan: "plus", features: plusOrg.features ?? [] });
		const withCap: EntitlementDocument = {
			flags: {
				...catalog.flags,
				max_members: { enabled: false, value: "100" },
			},
		};
		const traits = desiredTraitsForTenant(plusOrg);
		const store = memoryStore(new Map([[plusOrg.id, { document: withCap, traits }]]));
		const options = { dryRun: false, batchSize: 25, delayMs: 0, orgId: null, afterOrgId: null };
		const hooks = {
			store,
			listTenants: async () => [plusOrg],
			sleep: async () => undefined,
		};
		const first = await runFlagsmithTenantBackfill(options, hooks);
		expect(first.summary.unchanged).toBe(1);
		expect(first.summary.updated).toBe(0);
		expect(store.writes).toBe(0);
		const second = await runFlagsmithTenantBackfill(options, hooks);
		expect(second.summary.unchanged).toBe(1);
		expect(store.writes).toBe(0);
		const kept = await store.snapshot(plusOrg.id);
		expect(kept?.document.flags.max_members).toEqual({ enabled: false, value: "100" });
	});

	test("a developer snapshot does not pin the developer member cap onto plus", async () => {
		const developer = desiredDocumentForTenant({ plan: "developer" });
		const store = memoryStore(
			new Map([
				[
					plusOrg.id,
					{
						document: developer,
						traits: { org_id: plusOrg.id, plan: "developer", org_slug: plusOrg.slug, org_name: plusOrg.name },
					},
				],
			]),
		);
		const result = await runFlagsmithTenantBackfill(
			{ dryRun: false, batchSize: 25, delayMs: 0, orgId: "org-plus", afterOrgId: null },
			{
				store,
				listTenants: async () => [plusOrg],
				sleep: async () => undefined,
			},
		);
		expect(result.summary.updated).toBe(1);
		const written = await store.snapshot(plusOrg.id);
		expect(written?.traits.plan).toBe("plus");
		expect(written?.document.flags.max_members?.value).toBe("30");
		expect(exceptionsAgainstPlan(written!.document).flags.max_members).toBeUndefined();
	});

	test("an update for trait drift still writes the stored max_members cap", async () => {
		const catalog = desiredDocumentForTenant({ plan: "plus", features: plusOrg.features ?? [] });
		const withCap: EntitlementDocument = {
			flags: {
				...catalog.flags,
				max_members: { enabled: false, value: "100" },
			},
		};
		const store = memoryStore(
			new Map([
				[
					plusOrg.id,
					{
						document: withCap,
						traits: { org_id: plusOrg.id, plan: "developer", org_slug: plusOrg.slug, org_name: plusOrg.name },
					},
				],
			]),
		);
		const result = await runFlagsmithTenantBackfill(
			{ dryRun: false, batchSize: 25, delayMs: 0, orgId: "org-plus", afterOrgId: null },
			{
				store,
				listTenants: async () => [plusOrg],
				sleep: async () => undefined,
			},
		);
		expect(result.summary.updated).toBe(1);
		expect(store.writes).toBe(1);
		const written = await store.snapshot(plusOrg.id);
		expect(written?.document.flags.max_members).toEqual({ enabled: false, value: "100" });
		expect(written?.traits.plan).toBe("plus");
		expect(exceptionsAgainstPlan(written!.document).flags.max_members).toEqual({
			enabled: false,
			value: "100",
		});
	});

	test("batchSize 1 processes one of three tenants", async () => {
		const tenants: TenantBackfillRow[] = [
			{ ...plusOrg, id: "org-a", slug: "a", name: "A" },
			{ ...plusOrg, id: "org-b", slug: "b", name: "B" },
			{ ...plusOrg, id: "org-c", slug: "c", name: "C" },
		];
		const listed: string[] = [];
		const store = memoryStore(new Map());
		const result = await runFlagsmithTenantBackfill(
			{ dryRun: false, batchSize: 1, delayMs: 0, orgId: null, afterOrgId: null },
			{
				store,
				listTenants: async () => {
					listed.push(...tenants.map(row => row.id));
					return tenants;
				},
				sleep: async () => undefined,
			},
		);
		expect(listed).toEqual(["org-a", "org-b", "org-c"]);
		expect(result.summary.orgs).toBe(1);
		expect(result.summary.created).toBe(1);
		expect(store.writes).toBe(1);
		expect(await store.snapshot("org-a")).not.toBeNull();
		expect(await store.snapshot("org-b")).toBeNull();
		expect(await store.snapshot("org-c")).toBeNull();
	});

	test("skips a tenant whose organisation row was deleted before write", async () => {
		const store = memoryStore(new Map());
		const result = await runFlagsmithTenantBackfill(
			{ dryRun: false, batchSize: 25, delayMs: 0, orgId: null, afterOrgId: null },
			{
				store,
				listTenants: async () => [plusOrg],
				orgExists: async () => false,
				sleep: async () => undefined,
			},
		);
		expect(result.exitCode).toBe(0);
		expect(result.summary.skipped).toBe(1);
		expect(result.summary.created).toBe(0);
		expect(store.writes).toBe(0);
		expect(result.lines.some(line => line.includes("organisation was deleted"))).toBe(true);
	});
});

describe("planForBackfillGrant", () => {
	afterEach(() => {
		EditionPolicyService.clearTestOverrides();
	});

	test("hosted uses the grant plan", () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted" });
		expect(planForBackfillGrant("plus")).toBe("plus");
		expect(planForBackfillGrant(null)).toBe("developer");
	});

	test("self-host uses the install plan even when a developer grant remains", () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "selfhosted" });
		expect(planForBackfillGrant("developer")).toBe(PlanService.installPlan());
	});
});

describe("classifyIdentitySync", () => {
	test("create vs unchanged vs update", () => {
		const document = templateDocumentForPlan("developer");
		const traits = desiredTraitsForTenant({
			id: "o1",
			slug: "s",
			name: "n",
			plan: "developer",
			features: [],
			overlay_features: [],
			source: null,
		});
		expect(classifyIdentitySync(null, { document, traits })).toBe("created");
		expect(classifyIdentitySync({ document, traits: { ...traits, extra: "x" } }, { document, traits })).toBe(
			"unchanged",
		);
		expect(
			classifyIdentitySync({ document: templateDocumentForPlan("plus"), traits }, { document, traits }),
		).toBe("updated");
	});
});
