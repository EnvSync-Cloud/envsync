import { ForbiddenError } from "@/libs/errors";
import type { FlagEvaluation } from "@/services/feature-flags.client";
import { FeatureFlagsService } from "@/services/feature-flags.service";

/**
 * Live Flagsmith evaluation used as a kill-switch beside entitlements.
 *
 * - Live `enabled: false` (not defaulted) closes the route.
 * - Degraded / unconfigured Flagsmith (`degraded` or `defaulted`) does not close
 *   the route. Entitlement and plan guards still apply. Local/dev without a
 *   Flagsmith server key keeps working.
 */
export function liveFeatureFlagBlocks(evaluation: FlagEvaluation & { degraded: boolean }): boolean {
	return evaluation.degraded === false && evaluation.defaulted === false && evaluation.enabled !== true;
}

export async function assertLiveFeatureFlag(input: {
	orgId: string;
	userId: string;
	flag: string;
}): Promise<void> {
	const evaluation = await FeatureFlagsService.getInstance().evaluateFlag(input.flag, {
		orgId: input.orgId,
		userId: input.userId,
	});
	if (liveFeatureFlagBlocks(evaluation)) {
		throw new ForbiddenError(`This feature is disabled (${input.flag}).`, "FEATURE_FLAG_DISABLED");
	}
}
