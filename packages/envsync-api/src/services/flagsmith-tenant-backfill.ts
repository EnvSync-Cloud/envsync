import { AppError } from "@/libs/errors";
import { DB } from "@/libs/db";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { FlagsmithAdminEntitlementClient } from "@/services/flagsmith-admin-entitlement.client";
import {
	FLAGSMITH_ORG_ID_TRAIT_KEY,
	FLAGSMITH_ORG_NAME_TRAIT_KEY,
	FLAGSMITH_ORG_SLUG_TRAIT_KEY,
	FLAGSMITH_PLAN_TRAIT_KEY,
	desiredDocumentForTenant,
	entitlementDocumentsEqual,
	identityTraitsMatchDesired,
	planSegmentByPlan,
	preserveStoredCapOverrides,
} from "@/services/flagsmith-plan-segments";
import type { EntitlementDocument } from "@/services/hosted-entitlement";
import { isMissingGrantTable } from "@/services/org-feature-grant.service";
import { PlanService } from "@/services/plan.service";
import { parsePlanId, type PlanId } from "@/services/plan.catalog";
import { config } from "@/utils/env";
import {
	parseFlagsmithBackfillArgs,
	type FlagsmithBackfillOptions,
} from "@/services/flagsmith-tenant-backfill-args";

export { parseFlagsmithBackfillArgs, type FlagsmithBackfillOptions };

export type FlagsmithBackfillSummary = {
	dry_run: boolean;
	orgs: number;
	created: number;
	updated: number;
	unchanged: number;
	skipped: number;
	failures: number;
};

export type FlagsmithIdentitySnapshot = {
	document: EntitlementDocument;
	traits: Record<string, string>;
};

export type FlagsmithBackfillStore = {
	snapshot: (orgId: string) => Promise<FlagsmithIdentitySnapshot | null>;
	write: (orgId: string, document: EntitlementDocument, traits: Record<string, string>) => Promise<void>;
};

export type FlagsmithBackfillHooks = {
	store?: FlagsmithBackfillStore;
	sleep?: (ms: number) => Promise<void>;
	listTenants?: (options: FlagsmithBackfillOptions) => Promise<TenantBackfillRow[]>;
	orgExists?: (orgId: string) => Promise<boolean>;
};

export type TenantBackfillRow = {
	id: string;
	slug: string;
	name: string;
	plan: PlanId;
	features: string[] | null;
	overlay_features: string[] | null;
	source: string | null;
};

export function emptyBackfillSummary(dryRun: boolean): FlagsmithBackfillSummary {
	return {
		dry_run: dryRun,
		orgs: 0,
		created: 0,
		updated: 0,
		unchanged: 0,
		skipped: 0,
		failures: 0,
	};
}

function defaultSleep(ms: number): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	return new Promise(resolve => setTimeout(resolve, ms));
}

async function orgExistsInDb(orgId: string): Promise<boolean> {
	const db = await DB.getInstance();
	const row = await db.selectFrom("orgs").select("id").where("id", "=", orgId).executeTakeFirst();
	return Boolean(row);
}

export function fallbackPlanForInstall(): PlanId {
	if (EditionPolicyService.isHosted()) return "developer";
	return PlanService.installPlan();
}

/** Hosted uses the grant plan. Self-host uses the install plan, matching live evaluation. */
export function planForBackfillGrant(rowPlan: string | null | undefined): PlanId {
	if (EditionPolicyService.isHosted()) return parsePlanId(rowPlan, "developer");
	return PlanService.installPlan();
}

export function desiredTraitsForTenant(row: TenantBackfillRow): Record<string, string> {
	return {
		[FLAGSMITH_ORG_ID_TRAIT_KEY]: row.id,
		[FLAGSMITH_PLAN_TRAIT_KEY]: row.plan,
		[FLAGSMITH_ORG_SLUG_TRAIT_KEY]: row.slug,
		[FLAGSMITH_ORG_NAME_TRAIT_KEY]: row.name,
	};
}

export function classifyIdentitySync(
	current: FlagsmithIdentitySnapshot | null,
	desired: FlagsmithIdentitySnapshot,
): "created" | "updated" | "unchanged" {
	if (!current) return "created";
	if (
		entitlementDocumentsEqual(current.document, desired.document) &&
		identityTraitsMatchDesired(current.traits, desired.traits)
	) {
		return "unchanged";
	}
	return "updated";
}

async function listTenantsFromDb(options: FlagsmithBackfillOptions): Promise<TenantBackfillRow[]> {
	const db = await DB.getInstance();
	const fallback = fallbackPlanForInstall();
	try {
		let query = db
			.selectFrom("orgs")
			.leftJoin("org_feature_grant", "org_feature_grant.org_id", "orgs.id")
			.select([
				"orgs.id",
				"orgs.slug",
				"orgs.name",
				"org_feature_grant.plan",
				"org_feature_grant.features",
				"org_feature_grant.overlay_features",
				"org_feature_grant.source",
			])
			.orderBy("orgs.id", "asc");
		if (options.orgId) {
			query = query.where("orgs.id", "=", options.orgId);
		}
		if (options.afterOrgId) {
			query = query.where("orgs.id", ">", options.afterOrgId);
		}
		const rows = await query.limit(options.batchSize).execute();
		return rows.map(row => ({
			id: row.id,
			slug: row.slug,
			name: row.name,
			plan: planForBackfillGrant(row.plan),
			features: row.features ?? null,
			overlay_features: row.overlay_features ?? null,
			source: row.source ?? null,
		}));
	} catch (error) {
		if (!isMissingGrantTable(error)) throw error;
		let query = db.selectFrom("orgs").select(["id", "slug", "name"]).orderBy("id", "asc");
		if (options.orgId) query = query.where("id", "=", options.orgId);
		if (options.afterOrgId) query = query.where("id", ">", options.afterOrgId);
		const rows = await query.limit(options.batchSize).execute();
		return rows.map(row => ({
			id: row.id,
			slug: row.slug,
			name: row.name,
			plan: fallback,
			features: null,
			overlay_features: null,
			source: null,
		}));
	}
}

export async function liveBackfillStore(options: {
	delayMs?: number;
	sleep?: (ms: number) => Promise<void>;
} = {}): Promise<FlagsmithBackfillStore> {
	const adminKey = config.FLAGSMITH_ADMIN_API_KEY?.trim() ?? "";
	if (!adminKey) {
		throw new AppError("Flagsmith admin key is not configured.", 503, "FLAGSMITH_UNAVAILABLE");
	}
	const client = new FlagsmithAdminEntitlementClient(adminKey, config.FLAGSMITH_API_URL, {
		delayMs: options.delayMs,
		sleep: options.sleep,
	});
	return {
		snapshot: orgId => client.snapshot(orgId),
		write: (orgId, document, traits) => client.write(orgId, document, traits),
	};
}

export async function runFlagsmithTenantBackfill(
	options: FlagsmithBackfillOptions,
	hooks: FlagsmithBackfillHooks = {},
): Promise<{ summary: FlagsmithBackfillSummary; lines: string[]; exitCode: number }> {
	const summary = emptyBackfillSummary(options.dryRun);
	const lines: string[] = [];
	const sleep = hooks.sleep ?? defaultSleep;
	const listTenants = hooks.listTenants ?? listTenantsFromDb;

	const listed = await listTenants(options);
	const batchSize = Math.min(Math.max(Math.floor(options.batchSize) || 1, 1), 500);
	const tenants = listed.slice(0, batchSize);
	summary.orgs = tenants.length;
	const orgExists =
		hooks.orgExists ?? (hooks.listTenants ? async () => true : orgExistsInDb);

	let store = hooks.store;
	if (!store) {
		try {
			store = await liveBackfillStore({ delayMs: options.delayMs, sleep });
		} catch (error) {
			const message = error instanceof Error ? error.message : "Flagsmith admin key is not configured.";
			if (options.dryRun) {
				for (const tenant of tenants) {
					const segment = planSegmentByPlan(tenant.plan).name;
					lines.push(`would sync ${tenant.slug} plan=${tenant.plan} segment=${segment}`);
					summary.created += 1;
				}
				lines.push(`dry-run: ${message}`);
				lines.push(formatBackfillSummary(summary));
				return { summary, lines, exitCode: 0 };
			}
			lines.push(message);
			summary.failures += 1;
			lines.push(formatBackfillSummary(summary));
			return { summary, lines, exitCode: 1 };
		}
	}

	for (const tenant of tenants) {
		const catalogDocument = desiredDocumentForTenant({
			plan: tenant.plan,
			features: tenant.features ?? undefined,
			overlay_features: tenant.overlay_features ?? undefined,
		});
		const desiredTraits = desiredTraitsForTenant(tenant);
		const segment = planSegmentByPlan(tenant.plan).name;
		try {
			const current = await store.snapshot(tenant.id);
			const desiredDocument = preserveStoredCapOverrides(catalogDocument, current?.document);
			const action = classifyIdentitySync(current, { document: desiredDocument, traits: desiredTraits });
			if (action === "unchanged") {
				summary.unchanged += 1;
				lines.push(`keep ${tenant.slug} plan=${tenant.plan} segment=${segment}`);
			} else if (options.dryRun) {
				summary[action] += 1;
				lines.push(`would ${action === "created" ? "create" : "update"} ${tenant.slug} plan=${tenant.plan} segment=${segment}`);
			} else {
				if (!(await orgExists(tenant.id))) {
					summary.skipped += 1;
					lines.push(`skip ${tenant.slug}: organisation was deleted`);
					continue;
				}
				await store.write(tenant.id, desiredDocument, desiredTraits);
				summary[action] += 1;
				lines.push(`${action === "created" ? "created" : "updated"} ${tenant.slug} plan=${tenant.plan} segment=${segment}`);
			}
		} catch (error) {
			summary.failures += 1;
			const reason = error instanceof Error ? error.message : "unknown error";
			lines.push(`fail ${tenant.slug}: ${reason}`);
		}
	}

	lines.push(formatBackfillSummary(summary));
	return { summary, lines, exitCode: summary.failures > 0 ? 1 : 0 };
}

export function formatBackfillSummary(summary: FlagsmithBackfillSummary): string {
	return [
		`flagsmith-backfill ${summary.dry_run ? "dry-run " : ""}complete:`,
		`orgs=${summary.orgs}`,
		`created=${summary.created}`,
		`updated=${summary.updated}`,
		`unchanged=${summary.unchanged}`,
		`skipped=${summary.skipped}`,
		`failures=${summary.failures}`,
	].join(" ");
}
