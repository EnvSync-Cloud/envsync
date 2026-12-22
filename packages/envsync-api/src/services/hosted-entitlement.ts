import { AppError } from "@/libs/errors";
import { config } from "@/utils/env";
import {
	CONTROL_FLAGS,
	isControlFlag,
	isEnterpriseFeature,
	type ControlFlag,
	type EnterpriseFeature,
} from "@/services/entitlement.types";
import {
	applyOverlay,
	eeFeaturesForPlan,
	HOSTED_OVERLAY_FLAGS,
	limitsForPlan,
	normalizeOverlayFeatures,
	parsePlanId,
	planChannel,
	type HostedOverlayFlag,
	type PlanId,
	type PlanLimits,
} from "@/services/plan.catalog";

type ResolvedHostedPlan = {
	plan: PlanId;
	limits: PlanLimits;
	features: EnterpriseFeature[];
	overlay_features: HostedOverlayFlag[];
	source: string;
};

/** Cap numbers stored on the Flagsmith identity. Empty uses the plan catalog. */
export const CAP_FLAG_KEYS = [
	"max_projects",
	"max_members",
	"max_api_keys",
	"max_webhooks",
	"audit_retention_days",
	"max_orgs",
] as const;

export type CapFlagKey = (typeof CAP_FLAG_KEYS)[number];

const LIMIT_FLAG_KEYS = [
	"change_requests",
	"point_in_time",
	"byok_secrets",
	"managed_secrets",
	"sso",
	"integrations",
	"rotation",
	"certificates",
] as const satisfies readonly (keyof PlanLimits)[];

export type EntitlementFlagState = {
	enabled: boolean;
	value: string | null;
};

export type EntitlementDocument = {
	flags: Record<string, EntitlementFlagState>;
};

export type HostedGrantPatch = {
	plan?: PlanId;
	features?: readonly string[];
	overlay_features?: readonly string[];
	limits?: Partial<PlanLimits>;
	controls?: Partial<Record<ControlFlag, boolean>>;
	source?: string;
	updatedBy?: string;
};

export type HostedGrantView = {
	org_id: string;
	unrestricted: false;
	plan: PlanId;
	features: string[];
	overlay_features: string[];
	controls: Record<ControlFlag, boolean>;
	limits: PlanLimits;
	source: string | null;
	updated_by: string | null;
	created_at: string | null;
	updated_at: string | null;
};

/**
 * CI, local dev, and the UI harness have no Flagsmith identity.
 * They keep the enterprise ceiling the suites were written against.
 * Production with no identity stays on the developer plan.
 */
const AUTOMATIC_SIGNUP_SOURCES = new Set(["hosted_dashboard", "hosted_signup"]);

function suiteCeiling(): boolean {
	return process.env.NODE_ENV !== "production";
}

function legacyTestCeiling(): ResolvedHostedPlan {
	const limits = limitsForPlan("enterprise", "hosted");
	const features = [
		...eeFeaturesForPlan("enterprise").filter(feature => feature !== "multi_org"),
		...CONTROL_FLAGS,
	];
	return {
		plan: "enterprise",
		limits,
		features,
		overlay_features: [],
		source: "hosted_default",
	};
}

export function developerHostedPlan(): ResolvedHostedPlan {
	return {
		plan: "developer",
		limits: limitsForPlan("developer", "hosted"),
		features: [],
		overlay_features: [],
		source: "hosted_default",
	};
}

function flagValue(document: EntitlementDocument, key: string): string | null {
	const value = document.flags[key]?.value;
	if (value == null) return null;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : null;
}

function applyCap(limits: PlanLimits, key: CapFlagKey, raw: string) {
	if (raw === "unlimited") {
		limits[key] = null;
		return;
	}
	const parsed = Number(raw);
	if (Number.isInteger(parsed) && parsed >= 0) {
		limits[key] = parsed;
	}
}

/**
 * Reads one Flagsmith identity. A missing document is the developer plan with
 * every feature off. A stored cap replaces the catalog number. An empty cap
 * keeps the catalog number for `plan`.
 */
export function resolveHostedDocument(document: EntitlementDocument | null): ResolvedHostedPlan {
	if (!document) return developerHostedPlan();
	const plan = parsePlanId(flagValue(document, "plan") ?? undefined, "developer");
	const limits = limitsForPlan(plan, "hosted");
	for (const key of CAP_FLAG_KEYS) {
		const raw = flagValue(document, key);
		if (raw) applyCap(limits, key, raw);
	}
	const enabled = new Set(
		Object.entries(document.flags)
			.filter(([, state]) => state.enabled)
			.map(([key]) => key),
	);
	for (const key of LIMIT_FLAG_KEYS) {
		if (document.flags[key]) limits[key] = enabled.has(key);
	}
	if (enabled.has("oidc") || enabled.has("saml") || enabled.has("sso")) {
		limits.sso = true;
	}
	if (enabled.has("integrations")) limits.integrations = true;
	if (enabled.has("rotation")) limits.rotation = true;
	const features = (Object.keys(document.flags) as string[]).filter(
		(key): key is EnterpriseFeature => isEnterpriseFeature(key) && key !== "multi_org" && enabled.has(key),
	);
	const overlay = HOSTED_OVERLAY_FLAGS.filter(flag => enabled.has(flag));
	return {
		plan,
		limits,
		features,
		overlay_features: [...overlay],
		source: "flagsmith",
	};
}

function capString(value: number | null): string {
	return value === null ? "unlimited" : String(value);
}

function controlsOf(features: readonly string[]): Record<ControlFlag, boolean> {
	return {
		agentic_vault: features.includes("agentic_vault"),
		mcp_server: features.includes("mcp_server"),
		project_integrations: features.includes("project_integrations"),
	};
}

/** Full plan template. Segments carry this. The identity stores only the differences. */
export function documentForPlan(
	plan: PlanId,
	features: readonly EnterpriseFeature[],
	limits: PlanLimits,
	controls: Record<ControlFlag, boolean>,
): EntitlementDocument {
	const flags: Record<string, EntitlementFlagState> = {
		plan: { enabled: true, value: plan },
	};
	for (const key of CAP_FLAG_KEYS) {
		flags[key] = { enabled: false, value: capString(limits[key]) };
	}
	const enabled = new Set(features.filter(feature => !isControlFlag(feature)));
	for (const feature of eeFeaturesForPlan("enterprise")) {
		if (feature === "multi_org" || isControlFlag(feature)) continue;
		flags[feature] = { enabled: enabled.has(feature), value: null };
	}
	for (const key of LIMIT_FLAG_KEYS) {
		flags[key] = { enabled: Boolean(limits[key]), value: null };
	}
	for (const key of CONTROL_FLAGS) {
		flags[key] = { enabled: controls[key], value: null };
	}
	return { flags };
}

export function mergeHostedGrant(current: ResolvedHostedPlan, patch: HostedGrantPatch): EntitlementDocument {
	const plan = patch.plan ?? current.plan;
	const planChanged = patch.plan !== undefined && patch.plan !== current.plan;
	const limits = planChanged ? limitsForPlan(plan, "hosted") : { ...current.limits };
	if (patch.limits) {
		for (const key of CAP_FLAG_KEYS) {
			if (patch.limits[key] !== undefined) limits[key] = patch.limits[key] ?? null;
		}
	}
	let features: EnterpriseFeature[];
	if (patch.features) {
		features = patch.features.filter((feature): feature is EnterpriseFeature => isEnterpriseFeature(feature) && !isControlFlag(feature));
	} else if (planChanged) {
		features = eeFeaturesForPlan(plan).filter(feature => feature !== "multi_org");
	} else {
		features = current.features.filter(feature => !isControlFlag(feature));
	}
	if (patch.overlay_features) {
		for (const flag of patch.overlay_features) {
			if (isEnterpriseFeature(flag) && !isControlFlag(flag) && !features.includes(flag)) {
				features.push(flag);
			}
			if (flag === "change_requests" || flag === "point_in_time" || flag === "byok_secrets" || flag === "certificates") {
				limits[flag] = true;
			}
			if (flag === "oidc" || flag === "saml" || flag === "sso") limits.sso = true;
			if (flag === "rotation") limits.rotation = true;
			if (flag === "integrations") limits.integrations = true;
		}
	} else if (planChanged && !patch.features) {
		const template = limitsForPlan(plan, "hosted");
		for (const key of LIMIT_FLAG_KEYS) limits[key] = template[key];
	}
	const controls = controlsOf(current.features);
	if (patch.controls) Object.assign(controls, patch.controls);
	if (patch.features) {
		for (const flag of CONTROL_FLAGS) {
			if (patch.features.includes(flag)) controls[flag] = true;
		}
	}
	return documentForPlan(plan, features, limits, controls);
}

function sameFlag(left: EntitlementFlagState | undefined, right: EntitlementFlagState | undefined): boolean {
	const leftValue = (left?.value ?? "").trim();
	const rightValue = (right?.value ?? "").trim();
	return (left?.enabled === true) === (right?.enabled === true) && leftValue === rightValue;
}

/** Identity overrides. The plan trait is not one of them; the matching segment supplies the template. */
export function exceptionsAgainstPlan(desired: EntitlementDocument): EntitlementDocument {
	const plan = parsePlanId(desired.flags.plan?.value ?? undefined, "developer");
	const template = documentForPlan(
		plan,
		eeFeaturesForPlan(plan).filter(feature => feature !== "multi_org"),
		limitsForPlan(plan, planChannel()),
		{ agentic_vault: false, mcp_server: false, project_integrations: false },
	);
	const flags: EntitlementDocument["flags"] = {};
	const keys = new Set([...Object.keys(desired.flags), ...Object.keys(template.flags)]);
	for (const key of keys) {
		if (key === "plan") continue;
		if (!sameFlag(desired.flags[key], template.flags[key])) {
			flags[key] = desired.flags[key] ?? { enabled: false, value: null };
		}
	}
	return { flags };
}

/** Segment template plus this organisation's overrides. */
export function grantFromTrait(plan: PlanId, overrides: EntitlementDocument): EntitlementDocument {
	const template = documentForPlan(
		plan,
		eeFeaturesForPlan(plan).filter(feature => feature !== "multi_org"),
		limitsForPlan(plan, planChannel()),
		{ agentic_vault: false, mcp_server: false, project_integrations: false },
	);
	for (const [key, flag] of Object.entries(overrides.flags)) {
		if (key === "plan") continue;
		template.flags[key] = flag;
	}
	template.flags.plan = { enabled: true, value: plan };
	return template;
}

function grantToPlan(grant: {
	plan: string;
	features: readonly string[];
	limits: PlanLimits | null;
	overlay_features: readonly string[];
	source: string;
}): ResolvedHostedPlan {
	const plan = parsePlanId(grant.plan, "developer");
	const applied = applyOverlay(
		grant.limits ?? limitsForPlan(plan, "hosted"),
		[...new Set([...eeFeaturesForPlan(plan), ...grant.features.filter(isEnterpriseFeature)])],
		grant.overlay_features,
	);
	return {
		plan,
		limits: applied.limits,
		features: applied.features,
		overlay_features: normalizeOverlayFeatures(grant.overlay_features),
		source: grant.source,
	};
}

/**
 * No Flagsmith document. An automatic signup row is the developer floor in
 * production. Everywhere else that row is ignored so the suites keep working.
 */
export function planWithoutFlagsmithDocument(grant: {
	plan: string;
	features: readonly string[];
	limits: PlanLimits | null;
	overlay_features: readonly string[];
	source: string;
} | null): ResolvedHostedPlan {
	const automatic = grant != null && AUTOMATIC_SIGNUP_SOURCES.has(grant.source);
	if (grant && (!suiteCeiling() || !automatic)) return grantToPlan(grant);
	if (suiteCeiling()) return legacyTestCeiling();
	return developerHostedPlan();
}

export function grantView(orgId: string, resolved: ResolvedHostedPlan, updatedBy: string | null = null): HostedGrantView {
	return {
		org_id: orgId,
		unrestricted: false,
		plan: resolved.plan,
		features: resolved.features.filter(feature => !isControlFlag(feature)),
		overlay_features: resolved.overlay_features,
		controls: controlsOf(resolved.features),
		limits: resolved.limits,
		source: resolved.source,
		updated_by: updatedBy,
		created_at: null,
		updated_at: null,
	};
}

type Store = {
	read: (orgId: string) => Promise<EntitlementDocument | null>;
	write: (orgId: string, document: EntitlementDocument) => Promise<void>;
	remove?: (orgId: string) => Promise<void>;
};

export const HostedEntitlementOverrides: {
	store: Store | null;
} = { store: null };

async function liveStore(): Promise<Store> {
	const adminKey = config.FLAGSMITH_ADMIN_API_KEY?.trim() ?? "";
	if (!adminKey) {
		throw new AppError("Flagsmith admin key is not configured.", 503, "FLAGSMITH_UNAVAILABLE");
	}
	const { FlagsmithAdminEntitlementClient } = await import("@/services/flagsmith-admin-entitlement.client");
	return new FlagsmithAdminEntitlementClient(adminKey, config.FLAGSMITH_API_URL);
}

async function store(): Promise<Store> {
	if (HostedEntitlementOverrides.store) return HostedEntitlementOverrides.store;
	return liveStore();
}

function flagsmithWriteConfigured(): boolean {
	if (HostedEntitlementOverrides.store) return true;
	return Boolean(config.FLAGSMITH_ADMIN_API_KEY?.trim());
}

export class HostedEntitlementService {
	public static async readDocument(orgId: string): Promise<EntitlementDocument | null> {
		try {
			const { resolveIdentityTraits } = await import("@/services/flagsmith-identity-traits");
			const { HttpFlagsmithClient, MiniKmsServerKeyProvider, withFlagsmithDeadline } = await import(
				"@/services/feature-flags.client"
			);
			const states = await withFlagsmithDeadline(
				(async () => {
					const traits = await resolveIdentityTraits(orgId);
					return new HttpFlagsmithClient(new MiniKmsServerKeyProvider()).readIdentityStates(orgId, traits);
				})(),
			);
			if (!states) return null;
			const flags: Record<string, EntitlementFlagState> = {};
			for (const [key, state] of Object.entries(states)) flags[key] = state;
			return { flags };
		} catch {
			return null;
		}
	}

	public static async read(orgId: string): Promise<ResolvedHostedPlan> {
		const { OrgFeatureGrantService } = await import("@/services/org-feature-grant.service");
		if (OrgFeatureGrantService.hasTestOverride()) {
			const grant = await OrgFeatureGrantService.getGrant(orgId);
			if (!grant) return developerHostedPlan();
			return grantToPlan(grant);
		}
		const document = await this.readDocument(orgId);
		if (document) return resolveHostedDocument(document);
		const grant = await OrgFeatureGrantService.getGrant(orgId);
		return planWithoutFlagsmithDocument(grant);
	}

	public static async save(orgId: string, patch: HostedGrantPatch): Promise<HostedGrantView> {
		const writer = await store();
		const current = await this.readForWrite(orgId, writer);
		const document = mergeHostedGrant(current, patch);
		const resolved = resolveHostedDocument(document);
		const { OrgFeatureGrantService } = await import("@/services/org-feature-grant.service");
		await OrgFeatureGrantService.replaceGrant({
			orgId,
			plan: resolved.plan,
			features: resolved.features,
			overlay_features: resolved.overlay_features,
			source: patch.source ?? current.source,
			updatedBy: patch.updatedBy,
		});
		await writer.write(orgId, document);
		return grantView(orgId, resolved, patch.updatedBy ?? null);
	}

	/**
	 * Write baseline. A degraded runtime identity read is not a grant/catalog
	 * document: that would replace stored cap overrides with plan defaults.
	 */
	private static async readForWrite(orgId: string, writer: Store): Promise<ResolvedHostedPlan> {
		if (!flagsmithWriteConfigured()) {
			return this.read(orgId);
		}
		let snapshot: EntitlementDocument | null;
		try {
			snapshot = await writer.read(orgId);
		} catch {
			throw new AppError(
				"Flagsmith identity could not be read; refusing to overwrite stored entitlement caps.",
				503,
				"FLAGSMITH_UNAVAILABLE",
			);
		}
		if (snapshot) return resolveHostedDocument(snapshot);
		const { OrgFeatureGrantService } = await import("@/services/org-feature-grant.service");
		const grant = await OrgFeatureGrantService.getGrant(orgId);
		return planWithoutFlagsmithDocument(grant);
	}

	/** Deletes the Flagsmith identity for this organisation. Hosted only. A missing identity is success. */
	public static async removeIdentity(orgId: string): Promise<void> {
		const { EditionPolicyService } = await import("@/services/edition-policy.service");
		if (!EditionPolicyService.isHosted()) return;
		if (HostedEntitlementOverrides.store) {
			await HostedEntitlementOverrides.store.remove?.(orgId);
			return;
		}
		const adminKey = config.FLAGSMITH_ADMIN_API_KEY?.trim() ?? "";
		if (!adminKey) return;
		const { FlagsmithAdminEntitlementClient } = await import("@/services/flagsmith-admin-entitlement.client");
		await new FlagsmithAdminEntitlementClient(adminKey, config.FLAGSMITH_API_URL).remove(orgId);
	}

	public static async view(orgId: string): Promise<HostedGrantView> {
		if (HostedEntitlementOverrides.store) {
			return grantView(orgId, resolveHostedDocument(await HostedEntitlementOverrides.store.read(orgId)));
		}
		const adminKey = config.FLAGSMITH_ADMIN_API_KEY?.trim() ?? "";
		if (adminKey) {
			const { FlagsmithAdminEntitlementClient } = await import("@/services/flagsmith-admin-entitlement.client");
			const document = await new FlagsmithAdminEntitlementClient(adminKey, config.FLAGSMITH_API_URL).read(orgId);
			return grantView(orgId, resolveHostedDocument(document));
		}
		return grantView(orgId, await this.read(orgId));
	}
}
