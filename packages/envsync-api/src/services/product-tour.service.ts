import { DB } from "@/libs/db";
import { EntitlementService } from "@/services/entitlement.service";
import type { ProductTourStatus } from "@/types/db";

export type ProductTourEvent = "started" | "completed" | "skipped" | "dismissed";

export interface ProductTourStepInfo {
	id: string;
	available: boolean;
}

interface TourStepCatalogEntry {
	id: string;
	/** Org features that must be present. An empty list means the step is always available. */
	features?: readonly string[];
}

/**
 * Product tour steps and the features they cover. A step is skipped when the
 * org does not have its feature (for example Agent Vault or AI Gateway).
 * Keep in sync with the step catalog in apps/envsync-web/src/lib/product-tour.ts.
 */
export const PRODUCT_TOUR_STEPS: readonly TourStepCatalogEntry[] = [
	{ id: "projects" },
	{ id: "environments" },
	{ id: "secrets" },
	{ id: "agent-vault", features: ["agent_vault", "token_vault"] },
	{ id: "ai-gateway", features: ["ai_gateway"] },
	{ id: "settings" },
];

/** Terminal states are never downgraded, so the tour is not re-shown by accident. */
const TERMINAL_STATUSES: readonly ProductTourStatus[] = ["completed", "skipped", "dismissed"];

export class ProductTourService {
	public static async getState(user_id: string) {
		const db = await DB.getInstance();
		return db.selectFrom("product_tour_state").selectAll().where("user_id", "=", user_id).executeTakeFirst();
	}

	/**
	 * Record a tour event for the user. Replay (`started` after a terminal
	 * state) keeps the terminal state so the tour never auto-starts again.
	 */
	public static async recordEvent(user_id: string, org_id: string, event: ProductTourEvent) {
		const db = await DB.getInstance();
		const now = new Date();
		const existing = await this.getState(user_id);

		if (!existing) {
			const status: ProductTourStatus = event === "started" ? "started" : event;
			await db
				.insertInto("product_tour_state")
				.values({
					user_id,
					org_id,
					status,
					started_at: now,
					completed_at: event === "completed" ? now : null,
					skipped_at: event === "skipped" ? now : null,
					dismissed_at: event === "dismissed" ? now : null,
					created_at: now,
					updated_at: now,
				})
				.execute();
			return (await this.getState(user_id))!;
		}

		const terminal = TERMINAL_STATUSES.includes(existing.status);
		const nextStatus: ProductTourStatus =
			event === "started" && terminal ? existing.status : event === "started" ? "started" : event;

		const shared = {
			status: nextStatus,
			started_at: existing.started_at ?? now,
			updated_at: now,
		};
		const patch =
			event === "completed"
				? { ...shared, completed_at: now }
				: event === "skipped"
					? { ...shared, skipped_at: now }
					: event === "dismissed"
						? { ...shared, dismissed_at: now }
						: shared;

		await db
			.updateTable("product_tour_state")
			.set(patch)
			.where("user_id", "=", user_id)
			.execute();
		return (await this.getState(user_id))!;
	}

	/** Steps the org can see, keyed by feature. Absent features are skipped by the tour. */
	public static async describeSteps(org_id: string): Promise<ProductTourStepInfo[]> {
		const features = ((await EntitlementService.getOrgFeatures(org_id)) ?? []) as readonly string[];
		return PRODUCT_TOUR_STEPS.map(step => ({
			id: step.id,
			available: !step.features || step.features.some(feature => features.includes(feature)),
		}));
	}
}
