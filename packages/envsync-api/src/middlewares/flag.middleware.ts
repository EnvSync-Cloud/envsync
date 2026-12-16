import type { Context, MiddlewareHandler, Next } from "hono";

import { EntitlementService } from "@/services/entitlement.service";
import { isEnterpriseFeature } from "@/services/entitlement.types";
import { AppError } from "@/libs/errors";

/** Closes a route unless the organisation's Flagsmith grant (or self-host license) allows the feature. */
export const flagGuard = (feature: string): MiddlewareHandler => {
	return async (ctx: Context, next: Next) => {
		if (!isEnterpriseFeature(feature)) {
			throw new AppError(`Unknown feature flag ${feature}.`, 500, "FEATURE_FLAG_UNKNOWN");
		}
		const orgId = ctx.get("org_id") as string | undefined;
		if (!orgId) {
			throw new AppError("Organization context is required for this feature check.", 500, "ORG_CONTEXT_REQUIRED");
		}
		await EntitlementService.assertOrgFeature(orgId, feature);
		await next();
	};
};
