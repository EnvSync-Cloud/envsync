import { DB } from "@/libs/db";
import { EditionPolicyService } from "@/services/edition-policy.service";
import {
	FLAGSMITH_ORG_ID_TRAIT_KEY,
	FLAGSMITH_ORG_NAME_TRAIT_KEY,
	FLAGSMITH_ORG_SLUG_TRAIT_KEY,
	FLAGSMITH_PLAN_TRAIT_KEY,
} from "@/services/flagsmith-plan-segments";
import { OrgFeatureGrantService } from "@/services/org-feature-grant.service";
import { PlanService } from "@/services/plan.service";
import { parsePlanId, type PlanId } from "@/services/plan.catalog";

export type FlagTrait = {
	trait_key: string;
	trait_value: string;
};

export const IdentityTraitTestOverrides: {
	resolve: ((orgId: string) => Promise<FlagTrait[]> | FlagTrait[]) | null;
} = { resolve: null };

/**
 * Traits posted on Flagsmith identity evaluation so plan segments match.
 *
 * Hosted: `plan` comes from `org_feature_grant` (missing row → developer).
 * Self-host: `plan` is the install `ENVSYNC_PLAN`.
 * Org slug/name are omitted when the org row is missing.
 *
 * Failures stay on `{ org_id, plan: developer }` so evaluation still fail-safes.
 */
export async function resolveIdentityTraits(orgId: string): Promise<FlagTrait[]> {
	if (IdentityTraitTestOverrides.resolve) {
		return IdentityTraitTestOverrides.resolve(orgId);
	}

	const traits: FlagTrait[] = [{ trait_key: FLAGSMITH_ORG_ID_TRAIT_KEY, trait_value: orgId }];
	let plan: PlanId = "developer";

	try {
		if (EditionPolicyService.isHosted()) {
			const grant = await OrgFeatureGrantService.getGrant(orgId);
			plan = grant?.plan ?? "developer";
		} else {
			plan = PlanService.installPlan();
		}
	} catch {
		plan = parsePlanId(undefined, "developer");
	}
	traits.push({ trait_key: FLAGSMITH_PLAN_TRAIT_KEY, trait_value: plan });

	try {
		const db = await DB.getInstance();
		const org = await db
			.selectFrom("orgs")
			.select(["slug", "name"])
			.where("id", "=", orgId)
			.executeTakeFirst();
		if (org?.slug) {
			traits.push({ trait_key: FLAGSMITH_ORG_SLUG_TRAIT_KEY, trait_value: org.slug });
		}
		if (org?.name) {
			traits.push({ trait_key: FLAGSMITH_ORG_NAME_TRAIT_KEY, trait_value: org.name });
		}
	} catch {
		// Evaluation still runs with org_id + plan.
	}

	return traits;
}

export function traitsToRecord(traits: readonly FlagTrait[]): Record<string, string> {
	const record: Record<string, string> = {};
	for (const trait of traits) {
		record[trait.trait_key] = trait.trait_value;
	}
	return record;
}

export function recordToTraits(record: Record<string, string>): FlagTrait[] {
	return Object.entries(record).map(([trait_key, trait_value]) => ({ trait_key, trait_value }));
}
