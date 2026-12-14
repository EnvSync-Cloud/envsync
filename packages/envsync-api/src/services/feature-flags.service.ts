import { captureProductEvent } from "@/libs/posthog";
import { config } from "@/utils/env";

import {
	FlagCatalogueUnavailableError,
	HttpFlagsmithClient,
	MiniKmsServerKeyProvider,
	type FlagDefinition,
	type FlagEvaluation,
	type FlagIdentity,
	type FlagsmithClient,
} from "./feature-flags.client";

/** How long a good catalogue is reused before Flagsmith is asked again. */
const CATALOGUE_TTL_MS = 30_000;

/** Exposure events are deduplicated per identity, flag and variant within this bound. */
const EXPOSURE_DEDUP_LIMIT = 10_000;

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
 * Stable variant for one identity: the same org+user always lands in the same
 * bucket for the same flag, so the split follows the configured weights.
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

/** `org:<orgId>:user:<userId>` — the identity Flagsmith and the variant hash see. */
export function identityIdFor(identity: FlagIdentity): string {
	return `org:${identity.orgId}:user:${identity.userId}`;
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
 * Feature flags and A/B evaluation for one org and user.
 *
 * This sits BESIDE the plan and entitlement system: a flag can only reveal code
 * that the caller's plan already entitles. It never unlocks, grants, or
 * replaces entitlements, and it never holds configuration for security
 * controls or secrets.
 */
export class FeatureFlagsService {
	private static instance: FeatureFlagsService | null = null;

	private cached: { at: number; flags: FlagDefinition[] } | null = null;
	/** Last catalogue that loaded. Used so a dead Flagsmith still lists flags (all off). */
	private lastGood: FlagDefinition[] = [];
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

	/** Test-only: make the next catalogue read hit the client again. */
	expireCatalogueForTests(): void {
		this.cached = null;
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
		const { flags, degraded } = await this.catalogue();
		const identityId = identityIdFor(identity);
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

	async evaluateFlag(key: string, identity: FlagIdentity): Promise<FlagEvaluation & { degraded: boolean }> {
		const { flags, degraded } = await this.evaluateFlags(identity);
		const evaluation = flags[key] ?? defaultValue();
		return { ...evaluation, degraded };
	}

	/** Read-only flag list for the admin page. No key material, ever. */
	async listFlagDefinitions(): Promise<FlagDefinitionsResult> {
		const { flags, degraded } = await this.catalogue();
		return { flags, degraded };
	}

	/**
	 * One exposure event per assigned multivariate variant, so an experiment
	 * sees each assignment once. The payload carries the flag key and variant
	 * only — never an email, an identity, or any secret.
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
