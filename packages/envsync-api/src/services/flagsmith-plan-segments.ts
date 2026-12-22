import {
	CONTROL_FLAGS,
	isEnterpriseFeature,
	type ControlFlag,
	type EnterpriseFeature,
} from "@/services/entitlement.types";
import {
	CAP_FLAG_KEYS,
	documentForPlan,
	type EntitlementDocument,
	type EntitlementFlagState,
} from "@/services/hosted-entitlement";
import {
	applyOverlay,
	eeFeaturesForPlan,
	limitsForPlan,
	parsePlanId,
	planChannel,
	type PlanId,
	type PlanLimits,
} from "@/services/plan.catalog";

/** Identity trait Flagsmith plan segments match on. Values are `PlanId` (`developer` | `plus` | `enterprise`). */
export const FLAGSMITH_PLAN_TRAIT_KEY = "plan";

export const FLAGSMITH_ORG_ID_TRAIT_KEY = "org_id";
export const FLAGSMITH_ORG_SLUG_TRAIT_KEY = "org_slug";
export const FLAGSMITH_ORG_NAME_TRAIT_KEY = "org_name";

/**
 * Flagsmith segment names for the three hosted plan tiers.
 * Internal plan id `plus` is the Pro segment — the catalog has no `pro` id.
 */
export const FLAGSMITH_PLAN_SEGMENTS = [
	{
		plan: "developer",
		name: "Developer Plan",
		description: "Organisations whose plan trait is developer.",
	},
	{
		plan: "plus",
		name: "Pro Plan",
		description: "Organisations whose plan trait is plus (Pro).",
	},
	{
		plan: "enterprise",
		name: "Enterprise Plan",
		description: "Organisations whose plan trait is enterprise.",
	},
] as const satisfies readonly { plan: PlanId; name: string; description: string }[];

export type FlagsmithPlanSegment = (typeof FLAGSMITH_PLAN_SEGMENTS)[number];

export type FlagsmithSegmentCondition = {
	operator: string;
	property: string;
	value: string;
};

export type FlagsmithSegmentRule = {
	type: "ALL" | "ANY";
	rules: FlagsmithSegmentRule[];
	conditions: FlagsmithSegmentCondition[];
};

export function planSegmentByPlan(plan: PlanId): FlagsmithPlanSegment {
	const match = FLAGSMITH_PLAN_SEGMENTS.find(segment => segment.plan === plan);
	if (!match) {
		return FLAGSMITH_PLAN_SEGMENTS[0];
	}
	return match;
}

export function planIdForSegmentName(name: string): PlanId | null {
	const trimmed = name.trim();
	const match = FLAGSMITH_PLAN_SEGMENTS.find(segment => segment.name === trimmed);
	if (match) return match.plan;
	if (trimmed === "Plus Plan" || trimmed === "Plus+") return "plus";
	return null;
}

/** Nested ALL/ANY rule Flagsmith uses for a single trait equality. */
export function planSegmentRules(plan: PlanId): FlagsmithSegmentRule[] {
	return [
		{
			type: "ALL",
			rules: [
				{
					type: "ANY",
					rules: [],
					conditions: [
						{
							operator: "EQUAL",
							property: FLAGSMITH_PLAN_TRAIT_KEY,
							value: plan,
						},
					],
				},
			],
			conditions: [],
		},
	];
}

/** Drop server-assigned fields such as `id` before comparing rule trees. */
export function canonicalizeSegmentRules(rules: unknown): FlagsmithSegmentRule[] {
	if (!Array.isArray(rules)) return [];
	return rules.map(canonicalizeSegmentRule);
}

function canonicalizeSegmentRule(rule: unknown): FlagsmithSegmentRule {
	const row = isPlainObject(rule) ? rule : {};
	const nested = Array.isArray(row.rules) ? row.rules.map(canonicalizeSegmentRule) : [];
	const conditions: FlagsmithSegmentCondition[] = [];
	if (Array.isArray(row.conditions)) {
		for (const condition of row.conditions) {
			if (!isPlainObject(condition)) continue;
			conditions.push({
				operator: String(condition.operator ?? ""),
				property: String(condition.property ?? ""),
				value: String(condition.value ?? ""),
			});
		}
	}
	return {
		type: row.type === "ANY" ? "ANY" : "ALL",
		rules: nested,
		conditions,
	};
}

export function segmentRulesEqual(left: unknown, right: unknown): boolean {
	return JSON.stringify(canonicalizeSegmentRules(left)) === JSON.stringify(canonicalizeSegmentRules(right));
}

export function segmentDefinitionMatches(
	existing: { description?: string; rules?: unknown },
	desired: { description: string; rules: FlagsmithSegmentRule[] },
): boolean {
	return (existing.description ?? "") === desired.description && segmentRulesEqual(existing.rules, desired.rules);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

export function controlsFromFeatures(features: readonly string[]): Record<ControlFlag, boolean> {
	return {
		agentic_vault: features.includes("agentic_vault"),
		mcp_server: features.includes("mcp_server"),
		project_integrations: features.includes("project_integrations"),
	};
}

/** Segment feature-state template for one plan. Identity overrides store only differences from this. */
export function templateDocumentForPlan(plan: PlanId): EntitlementDocument {
	const features = eeFeaturesForPlan(plan).filter(feature => feature !== "multi_org");
	return documentForPlan(plan, features, limitsForPlan(plan, planChannel()), controlsFromFeatures(features));
}

export function desiredDocumentForTenant(input: {
	plan: PlanId;
	features?: readonly string[];
	overlay_features?: readonly string[];
	limits?: PlanLimits | null;
}): EntitlementDocument {
	const supplied = (input.features ?? []).filter((feature): feature is EnterpriseFeature =>
		isEnterpriseFeature(feature),
	);
	const baseFeatures = [...new Set([...eeFeaturesForPlan(input.plan), ...supplied])].filter(
		feature => feature !== "multi_org",
	);
	const applied = applyOverlay(
		input.limits ?? limitsForPlan(input.plan, planChannel()),
		baseFeatures,
		input.overlay_features,
	);
	return documentForPlan(input.plan, applied.features, applied.limits, controlsFromFeatures(applied.features));
}

/**
 * Identity cap overrides live on Flagsmith, not on `org_feature_grant`.
 * Rebuilding the desired document from the grant would reset those caps.
 */
export function preserveStoredCapOverrides(
	desired: EntitlementDocument,
	current: EntitlementDocument | null | undefined,
): EntitlementDocument {
	if (!current) return desired;
	const currentPlan = parsePlanId(current.flags.plan?.value ?? undefined, "developer");
	const catalog = templateDocumentForPlan(currentPlan);
	const flags = { ...desired.flags };
	let changed = false;
	for (const key of CAP_FLAG_KEYS) {
		const stored = current.flags[key];
		if (!stored) continue;
		if (flagEqual(stored, catalog.flags[key])) continue;
		flags[key] = { enabled: stored.enabled === true, value: stored.value ?? null };
		changed = true;
	}
	return changed ? { flags } : desired;
}

function flagEqual(left: EntitlementFlagState | undefined, right: EntitlementFlagState | undefined): boolean {
	const leftValue = (left?.value ?? "").trim();
	const rightValue = (right?.value ?? "").trim();
	return (left?.enabled === true) === (right?.enabled === true) && leftValue === rightValue;
}

export function entitlementDocumentsEqual(left: EntitlementDocument, right: EntitlementDocument): boolean {
	const keys = new Set([...Object.keys(left.flags), ...Object.keys(right.flags)]);
	for (const key of keys) {
		if (!flagEqual(left.flags[key], right.flags[key])) return false;
	}
	return true;
}

export function identityTraitsEqual(left: Record<string, string>, right: Record<string, string>): boolean {
	const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
	for (const key of keys) {
		if ((left[key] ?? "") !== (right[key] ?? "")) return false;
	}
	return true;
}

/** True when every desired trait is already stored. Extra Flagsmith traits are ignored. */
export function identityTraitsMatchDesired(current: Record<string, string>, desired: Record<string, string>): boolean {
	for (const [key, value] of Object.entries(desired)) {
		if ((current[key] ?? "") !== value) return false;
	}
	return true;
}

/** Feature keys a plan segment must override, including caps, SKUs, and control flags. */
export function featureKeysForPlanTemplate(plan: PlanId): string[] {
	return Object.keys(templateDocumentForPlan(plan).flags);
}

export function isControlFlagKey(key: string): key is ControlFlag {
	return (CONTROL_FLAGS as readonly string[]).includes(key);
}
