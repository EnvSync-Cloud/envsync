import { captureProductEvent } from "@/libs/posthog";
import { config } from "@/utils/env";

import { resolveIdentityTraits } from "./flagsmith-identity-traits";
import {
	FlagCatalogueUnavailableError,
	HttpFlagsmithClient,
	MiniKmsServerKeyProvider,
	type FlagDefinition,
	type FlagEvaluation,
	type FlagIdentity,
	type FlagsmithClient,
} from "./feature-flags.client";

/** How long a good catalogue or identity result is reused before Flagsmith is asked again. */
const CATALOGUE_TTL_MS = 30_000;

/** Exposure events are deduplicated per identity, flag and variant within this bound. */
const EXPOSURE_DEDUP_LIMIT = 10_000;

/** Bound on cached identity documents and on the identity string sent to Flagsmith. */
const IDENTITY_CACHE_LIMIT = 1024;
const MAX_IDENTITY_LENGTH = 512;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

export const FEATURE_FLAG_EXPOSURE_EVENT = "feature_flag_exposure";

/**
 * Test-only seam. Mock tests swap the catalogue source here so no test needs a
 * live Flagsmith. Production always uses `HttpFlagsmithClient`.
 */
export const FeatureFlagsTestOverrides: {
	client: FlagsmithClient | null;
	capture: ((input: { event: string; distinctId: string; orgId?: string; properties?: Record<string, string | number | boolean | null> }) => void) | null;
} = { client: null, capture: null };

/** The exposure payload. Carries the flag key and the variant — never an email or a secret. */
export function featureFlagExposureProperties(
	definition: FlagDefinition,
	evaluation: FlagEvaluation,
): Record<string, string | number | boolean | null> {
	return {
		flag_key: definition.key,
		variant: evaluation.variant,
		flag_kind: definition.kind,
		degraded: false,
	};
}

/** FNV-1a, 32 bit. Stable across processes and platforms for the variant bucket. */
export function fnv1a32(input: string): number {
	let hash = 0x811c9dc5;
	for (let index = 0; index < input.length; index++) {
		hash ^= input.charCodeAt(index);
		hash = Math.imul(hash, 0x01000193);
	}
	return hash >>> 0;
}

/**
 * Stable variant for one org: every user in the org lands in the same bucket
 * for the same flag, so the split follows the configured weights.
 */
export function pickVariant(definition: FlagDefinition, identityId: string): string | null {
	if (definition.kind !== "multivariate" || definition.variants.length === 0) {
		return null;
	}
	const bucket = fnv1a32(`${definition.key}:${identityId}`) % 100;
	let cursor = 0;
	for (const variant of definition.variants) {
		cursor += variant.weight;
		if (bucket < cursor) {
			return variant.name;
		}
	}
	return definition.variants[definition.variants.length - 1]?.name ?? null;
}

/**
 * Flagsmith identity identifier. The evaluation key is the org id.
 * The user id stays on the response as the caller and is not part of this key.
 * The 30 second success cache is keyed by the same org id.
 */
export function identityIdFor(identity: FlagIdentity): string {
	return identity.orgId;
}

/** Null when the org id must not be sent to Flagsmith. Callers then fail closed. */
function usableIdentityId(identity: FlagIdentity): string | null {
	if (typeof identity.orgId !== "string") return null;
	const orgId = identity.orgId;
	if (!orgId || CONTROL_CHARS.test(orgId) || orgId.length > MAX_IDENTITY_LENGTH) return null;
	return orgId;
}

function defaultValue(): FlagEvaluation {
	return { enabled: false, variant: null, defaulted: true };
}

function liveValue(definition: FlagDefinition, identityId: string): FlagEvaluation {
	if (!definition.enabled) {
		return { enabled: false, variant: null, defaulted: false };
	}
	if (definition.kind === "multivariate") {
		return { enabled: true, variant: pickVariant(definition, identityId), defaulted: false };
	}
	return { enabled: true, variant: null, defaulted: false };
}

export interface FeatureFlagsResult {
	flags: Record<string, FlagEvaluation>;
	degraded: boolean;
}

export interface FlagDefinitionsResult {
	flags: FlagDefinition[];
	degraded: boolean;
}

/**
 * Feature flags and A/B evaluation for one org.
 *
 * Flagsmith's identity identifier is the org id. Evaluation also posts `plan`
 * and org metadata traits so Developer / Pro / Enterprise segments match.
 * No per-org override means the environment default, and an override applies
 * to every user in the org. A good result is cached for 30 seconds, keyed by org id.
 *
 * When Flagsmith errors or times out, known keys return `enabled: false`,
 * `variant: null`, `defaulted: true`, and `degraded: true`. When no key is
 * known, `flags` is `{}`. Plan and entitlement gates are not consulted here.
 *
 * This sits BESIDE the plan and entitlement system: a flag can only reveal code
 * that the caller's plan already entitles. It never unlocks, grants, or
 * replaces entitlements, and it never holds configuration for security
 * controls or secrets.
 */
export class FeatureFlagsService {
	private static instance: FeatureFlagsService | null = null;

	private cached: { at: number; flags: FlagDefinition[] } | null = null;
	/** Last catalogue that loaded. Evaluation does not reuse its enabled bits after an outage. */
	private lastGood: FlagDefinition[] = [];
	/** Success cache keyed by org id. */
	private identityCache = new Map<string, { at: number; flags: Record<string, FlagEvaluation> }>();
	/** Flag keys seen on a resolved identity document. An outage defaults these off. */
	private lastIdentityKeys: string[] = [];
	private readonly exposures = new Set<string>();

	constructor(private readonly client: FlagsmithClient = new HttpFlagsmithClient(new MiniKmsServerKeyProvider())) {}

	static getInstance(): FeatureFlagsService {
		FeatureFlagsService.instance ??= new FeatureFlagsService();
		return FeatureFlagsService.instance;
	}

	/** Test-only: drop the shared instance so a test starts with a cold catalogue cache. */
	static resetForTests(): void {
		FeatureFlagsService.instance = null;
	}

	/**
	 * Test-only: make the next catalogue or identity read hit the client again.
	 * Known flag keys are kept so an outage after the TTL still defaults those flags off.
	 */
	expireCatalogueForTests(): void {
		this.cached = null;
		this.identityCache.clear();
	}

	private resolveClient(): FlagsmithClient {
		return FeatureFlagsTestOverrides.client ?? this.client;
	}

	/**
	 * The flag catalogue, with a short TTL cache. Resolves fast and never
	 * throws: `degraded` is true whenever the values are defaults.
	 */
	async catalogue(): Promise<FlagDefinitionsResult> {
		const now = Date.now();
		if (this.cached && now - this.cached.at < CATALOGUE_TTL_MS) {
			return { flags: this.cached.flags, degraded: false };
		}
		try {
			const flags = await this.withDeadline(this.resolveClient().listFlags());
			this.cached = { at: now, flags };
			this.lastGood = flags;
			return { flags, degraded: false };
		} catch {
			// Fail safe: defaults, quickly. The caller keeps working.
			return { flags: this.lastGood, degraded: true };
		}
	}

	/**
	 * Hard deadline on top of the client's own timeout, so a misbehaving client
	 * can never hold a request past the fail-safe window.
	 */
	private async withDeadline<T>(work: Promise<T>): Promise<T> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const deadline = new Promise<never>((_, reject) => {
			timer = setTimeout(
				() => reject(new FlagCatalogueUnavailableError("Flag evaluation timed out.")),
				config.FLAGSMITH_TIMEOUT_MS,
			);
		});
		try {
			return await Promise.race([work, deadline]);
		} finally {
			if (timer !== undefined) {
				clearTimeout(timer);
			}
			// The loser must not surface as an unhandled rejection.
			work.catch(() => undefined);
		}
	}

	async evaluateFlags(identity: FlagIdentity): Promise<FeatureFlagsResult> {
		const identityId = usableIdentityId(identity);
		if (!identityId) {
			return { flags: {}, degraded: true };
		}
		const client = this.resolveClient();
		if (client.evaluateIdentity) {
			const now = Date.now();
			const cached = this.identityCache.get(identityId);
			if (cached && now - cached.at < CATALOGUE_TTL_MS) {
				this.recordResolvedExposures(identity, cached.flags);
				return { flags: cached.flags, degraded: false };
			}
			try {
				const traits = await resolveIdentityTraits(identityId);
				const resolved = await this.withDeadline(client.evaluateIdentity(identityId, traits));
				if (resolved) {
					this.rememberIdentity(identityId, resolved, now);
					this.recordResolvedExposures(identity, resolved);
					return { flags: resolved, degraded: false };
				}
			} catch {
				return this.degradedEvaluations();
			}
		}
		const { flags, degraded } = await this.catalogue();
		const evaluations: Record<string, FlagEvaluation> = {};
		for (const definition of flags) {
			const evaluation = degraded ? defaultValue() : liveValue(definition, identityId);
			evaluations[definition.key] = evaluation;
			if (!degraded) {
				this.recordExposure(identity, definition, evaluation);
			}
		}
		return { flags: evaluations, degraded };
	}

	/** Previously seen keys go to the default (off). Last enabled values are not reused. */
	private degradedEvaluations(): FeatureFlagsResult {
		const flags: Record<string, FlagEvaluation> = {};
		const keys = new Set<string>(this.lastIdentityKeys);
		for (const definition of this.lastGood) keys.add(definition.key);
		for (const key of keys) flags[key] = defaultValue();
		return { flags, degraded: true };
	}

	private rememberIdentity(identityId: string, flags: Record<string, FlagEvaluation>, at: number): void {
		this.identityCache.delete(identityId);
		this.identityCache.set(identityId, { at, flags });
		while (this.identityCache.size > IDENTITY_CACHE_LIMIT) {
			const oldest = this.identityCache.keys().next().value;
			if (oldest === undefined) break;
			this.identityCache.delete(oldest);
		}
		const keys = new Set<string>(this.lastIdentityKeys);
		for (const key of Object.keys(flags)) keys.add(key);
		this.lastIdentityKeys = [...keys];
	}

	/** Identity results have no weight table. A non-null variant is the multivariate assignment. */
	private recordResolvedExposures(identity: FlagIdentity, flags: Record<string, FlagEvaluation>): void {
		for (const [key, evaluation] of Object.entries(flags)) {
			if (!evaluation.variant) continue;
			this.recordExposure(identity, {
				key,
				name: key,
				description: "",
				enabled: evaluation.enabled,
				kind: "multivariate",
				variants: [],
				default_variant: evaluation.variant,
			}, evaluation);
		}
	}

	async evaluateFlag(key: string, identity: FlagIdentity): Promise<FlagEvaluation & { degraded: boolean }> {
		const { flags, degraded } = await this.evaluateFlags(identity);
		const evaluation = flags[key] ?? defaultValue();
		return { ...evaluation, degraded };
	}

	/**
	 * Read-only flag list. No key material, ever. While the catalogue is
	 * degraded every known flag reads as off, so a stale `enabled` bit is not
	 * treated as live. The customer API does not expose this list.
	 */
	async listFlagDefinitions(): Promise<FlagDefinitionsResult> {
		const { flags, degraded } = await this.catalogue();
		if (!degraded) {
			return { flags, degraded: false };
		}
		return { flags: flags.map(definition => ({ ...definition, enabled: false })), degraded: true };
	}

	/**
	 * One exposure per org, flag, and variant. The payload carries the flag
	 * key and variant only — never an email, an identity, or any secret.
	 * The caller user id is the event distinct id and is not the evaluation key.
	 */
	private recordExposure(identity: FlagIdentity, definition: FlagDefinition, evaluation: FlagEvaluation): void {
		if (definition.kind !== "multivariate" || !evaluation.enabled || !evaluation.variant) {
			return;
		}
		const dedupKey = `${identityIdFor(identity)}:${definition.key}:${evaluation.variant}`;
		if (this.exposures.has(dedupKey)) {
			return;
		}
		if (this.exposures.size >= EXPOSURE_DEDUP_LIMIT) {
			this.exposures.clear();
		}
		this.exposures.add(dedupKey);
		const emit = FeatureFlagsTestOverrides.capture ?? captureProductEvent;
		emit({
			event: FEATURE_FLAG_EXPOSURE_EVENT,
			distinctId: identity.userId,
			orgId: identity.orgId,
			properties: featureFlagExposureProperties(definition, evaluation),
		});
	}
}

/** Evaluates flags with the shared instance. */
export function evaluateFeatureFlags(identity: FlagIdentity): Promise<FeatureFlagsResult> {
	return FeatureFlagsService.getInstance().evaluateFlags(identity);
}

/** The configured fail-safe timeout. Kept under two seconds by the env schema. */
export function featureFlagTimeoutMs(): number {
	return config.FLAGSMITH_TIMEOUT_MS;
}
