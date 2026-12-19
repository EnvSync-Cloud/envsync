import { config } from "@/utils/env";
import { EditionPolicyService } from "@/services/edition-policy.service";
import {
	eeFeaturesForPlan,
	limitsForPlan,
	parsePlanId,
	planChannel,
	type HostedOverlayFlag,
	type PlanId,
	type PlanLimits,
} from "@/services/plan.catalog";
import type { EnterpriseFeature } from "@/services/entitlement.types";

export type ResolvedPlan = {
	plan: PlanId;
	limits: PlanLimits;
	features: EnterpriseFeature[];
	overlay_features: HostedOverlayFlag[];
	source: string;
};

export class PlanService {
	public static installPlan(): PlanId {
		return parsePlanId(config.ENVSYNC_PLAN, "plus");
	}

	public static hostedMissingGrantPlan(): PlanId {
		return parsePlanId(config.ENVSYNC_HOSTED_DEFAULT_PLAN, "enterprise");
	}

	public static async resolve(orgId?: string | null): Promise<ResolvedPlan> {
		if (EditionPolicyService.isHosted() && orgId) {
			const { HostedEntitlementService } = await import("@/services/hosted-entitlement");
			return HostedEntitlementService.read(orgId);
		}

		const plan = this.installPlan();
		const channel = planChannel();
		return {
			plan,
			limits: limitsForPlan(plan, channel),
			features: EditionPolicyService.isOss() ? [] : eeFeaturesForPlan(plan),
			overlay_features: [],
			source: "install",
		};
	}
}
