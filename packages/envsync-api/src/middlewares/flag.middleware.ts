import type { Context, MiddlewareHandler, Next } from "hono";

import { EntitlementService } from "@/services/entitlement.service";
import { isEnterpriseFeature } from "@/services/entitlement.types";
import { assertLiveFeatureFlag } from "@/services/feature-flag-guard";
import { AppError } from "@/libs/errors";

/**
 * Closes a route unless the organisation's Flagsmith grant (or self-host license)
 * allows the feature. When Flagsmith is live and the same key is explicitly off,
 * the route stays closed even if the plan would entitle it. Unconfigured or
 * degraded Flagsmith skips that kill-switch so local/dev keeps working.
 */
export const flagGuard = (feature: string): MiddlewareHandler => {
	return async (ctx: Context, next: Next) => {
		if (!isEnterpriseFeature(feature)) {
			throw new AppError(`Unknown feature flag ${feature}.`, 500, "FEATURE_FLAG_UNKNOWN");
		}
		const orgId = ctx.get("org_id") as string | undefined;
		if (!orgId) {
			throw new AppError("Organization context is required for this feature check.", 500, "ORG_CONTEXT_REQUIRED");
		}
		const userId = (ctx.get("user_id") as string | undefined) ?? "anonymous";
		await assertLiveFeatureFlag({ orgId, userId, flag: feature });
		await EntitlementService.assertOrgFeature(orgId, feature);
		await next();
	};
};
