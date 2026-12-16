import type { Context } from "hono";

import { FeatureFlagsService } from "@/services/feature-flags.service";
import { ProductTourService, type ProductTourEvent } from "@/services/product-tour.service";
import { RoleService } from "@/services/role.service";
import { UserService } from "@/services/user.service";

/** Auto-start is for new admins only; an account older than this is never surprised with the tour. */
const AUTO_START_ACCOUNT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Read through the shared Flagsmith service. On only for this org. The user id is not the evaluation key. */
const PRODUCT_TOUR_FLAG = "product_tour";

function iso(value: Date | string | null | undefined): string | null {
	if (!value) return null;
	if (value instanceof Date) return value.toISOString();
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export class ProductTourController {
	private static async buildState(c: Context) {
		const user_id = c.get("user_id") as string;
		const org_id = c.get("org_id") as string;

		const [state, evaluation, steps, user] = await Promise.all([
			ProductTourService.getState(user_id),
			FeatureFlagsService.getInstance().evaluateFlag(PRODUCT_TOUR_FLAG, {
				orgId: org_id,
				userId: user_id,
			}),
			ProductTourService.describeSteps(org_id),
			UserService.getUser(user_id).catch(() => null),
		]);
		// Fail closed: a missing flag, an off flag, or a degraded Flagsmith all stay off.
		const enabled = evaluation.enabled === true && evaluation.degraded === false;

		let is_admin = false;
		if (user?.role_id) {
			try {
				const role = await RoleService.getRole(user.role_id);
				is_admin = Boolean(role.is_admin || role.is_master);
			} catch (error) {
				console.error(
					"Product tour role lookup failed:",
					error instanceof Error ? error.message : "unknown",
				);
			}
		}

		const status = state?.status ?? "none";
		const accountAgeMs = user?.created_at
			? Date.now() - new Date(user.created_at).getTime()
			: Number.POSITIVE_INFINITY;
		const auto_start =
			enabled && is_admin && status === "none" && accountAgeMs <= AUTO_START_ACCOUNT_AGE_MS;

		return {
			enabled,
			status,
			started_at: iso(state?.started_at),
			completed_at: iso(state?.completed_at),
			skipped_at: iso(state?.skipped_at),
			dismissed_at: iso(state?.dismissed_at),
			updated_at: iso(state?.updated_at),
			auto_start,
			steps,
		};
	}

	public static readonly getState = async (c: Context) => {
		return c.json(await ProductTourController.buildState(c));
	};

	public static readonly recordEvent = async (c: Context) => {
		const user_id = c.get("user_id") as string;
		const org_id = c.get("org_id") as string;
		const { event } = c.req.valid("json" as never) as { event: ProductTourEvent };

		await ProductTourService.recordEvent(user_id, org_id, event);

		return c.json(await ProductTourController.buildState(c));
	};
}
