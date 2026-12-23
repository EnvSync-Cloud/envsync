/**
 * Enterprise feature catalog for Coder-style entitlement claims (Phase 4).
 * Keep in sync with license-server claim issuers and EE route guards.
 */
export const CONTROL_FLAGS = ["agentic_vault", "agent_chat", "mcp_server", "project_integrations"] as const;

export type ControlFlag = (typeof CONTROL_FLAGS)[number];

export function isControlFlag(value: string): value is ControlFlag {
	return (CONTROL_FLAGS as readonly string[]).includes(value);
}

export function emptyControls(): Record<ControlFlag, boolean> {
	const controls = {} as Record<ControlFlag, boolean>;
	for (const flag of CONTROL_FLAGS) controls[flag] = false;
	return controls;
}

export function controlsFromFeatures(features: readonly string[]): Record<ControlFlag, boolean> {
	const controls = {} as Record<ControlFlag, boolean>;
	for (const flag of CONTROL_FLAGS) controls[flag] = features.includes(flag);
	return controls;
}

export const ENTERPRISE_FEATURES = [
	"management",
	"oidc",
	"saml",
	"rotation",
	"dynamic_secrets",
	"log_forwarding",
	"integrations",
	"multi_org",
	"kms",
	...CONTROL_FLAGS,
] as const;

export type EnterpriseFeature = (typeof ENTERPRISE_FEATURES)[number];

export const ALL_ENTERPRISE_FEATURES: EnterpriseFeature[] = [...ENTERPRISE_FEATURES];

/** Default features when a valid enterprise license has no explicit features[] claim. */
export const DEFAULT_ENTERPRISE_FEATURE_SET: EnterpriseFeature[] = [
	"management",
	"oidc",
	"saml",
	"rotation",
	"dynamic_secrets",
	"log_forwarding",
	"integrations",
	"kms",
	...CONTROL_FLAGS,
];

export function isEnterpriseFeature(value: string): value is EnterpriseFeature {
	return (ALL_ENTERPRISE_FEATURES as readonly string[]).includes(value);
}

export type EntitlementClaims = {
	/** Claim schema version */
	ver: number;
	/** Install fingerprint this entitlement is bound to */
	install_fingerprint: string;
	edition: "enterprise";
	/** Feature flags granted by this license */
	features: EnterpriseFeature[];
	/** Max orgs on self-host; omit or 1 for single-tenant default */
	max_orgs?: number;
	/** Optional seat count */
	seats?: number;
	/** Issuer label */
	iss?: string;
	/** Standard JWT exp (seconds) */
	exp?: number;
	/** Not before */
	nbf?: number;
	/** Issued at */
	iat?: number;
};

export type VerifiedEntitlement = {
	claims: EntitlementClaims;
	/** Verification key id from the JWT protected header. */
	kid?: string;
	/** Raw JWT or "certificate" / "dev" source */
	source: "jwt" | "certificate" | "test";
	/** Wall-clock when crypto verification last succeeded */
	verified_at: Date;
	/** True if past exp but within grace window */
	in_grace: boolean;
	expires_at: Date | null;
};
