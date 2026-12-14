import { KMSClient } from "@/libs/kms/client";
import infoLogs, { LogTypes } from "@/libs/logger";
import { config } from "@/utils/env";

export type FlagKind = "boolean" | "multivariate";

/** One variant of a multivariate flag. `weight` is a percentage of evaluations, 100 per flag. */
export interface FlagVariant {
	name: string;
	weight: number;
}

/** A flag as the self-hosted Flagsmith service describes it. Never carries key material. */
export interface FlagDefinition {
	key: string;
	name: string;
	description: string;
	enabled: boolean;
	kind: FlagKind;
	variants: FlagVariant[];
	default_variant: string | null;
}

export interface FlagIdentity {
	orgId: string;
	userId: string;
}

export interface FlagEvaluation {
	enabled: boolean;
	variant: string | null;
	defaulted: boolean;
}

/**
 * The flag catalogue source. Only ever returns flag definitions; it never
 * returns the Flagsmith server key or any other secret.
 */
export interface FlagsmithClient {
	listFlags(): Promise<FlagDefinition[]>;
}

/** Resolves the Flagsmith server-side environment key. Never returns it to callers that log. */
export interface ServerKeyProvider {
	getKey(): Promise<string | null>;
}

/** Raised when the flag catalogue cannot be fetched. The service turns this into defaults. */
export class FlagCatalogueUnavailableError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "FlagCatalogueUnavailableError";
	}
}

/**
 * Test and setup helper: a key that is already in memory.
 * The production path is {@link MiniKmsServerKeyProvider} — the key is sealed
 * in miniKMS and is never stored in Postgres, env files, or the web bundle.
 */
export class StaticServerKeyProvider implements ServerKeyProvider {
	constructor(private readonly key: string | null) {}

	async getKey(): Promise<string | null> {
		return this.key;
	}
}

/** AAD for the Flagsmith server key envelope. Changing it invalidates existing envelopes. */
export const FLAGSMITH_KEY_AAD = "flagsmith/server-key/v1";

/**
 * Envelope format written by the deploy/seal step:
 * `enc:v1:<orgId>:<scopeId>:<keyVersionId>:<base64 ciphertext>`
 *
 * The envelope is ciphertext only. Opening it requires miniKMS, so the
 * plaintext key never lands in Postgres, an env file, or the browser bundle.
 */
export const FLAGSMITH_ENVELOPE_PREFIX = "enc:v1:";

type ParsedEnvelope = {
	orgId: string;
	scopeId: string;
	keyVersionId: string;
	ciphertext: string;
};

export function parseKeyEnvelope(ref: string): ParsedEnvelope | null {
	if (!ref || !ref.startsWith(FLAGSMITH_ENVELOPE_PREFIX)) {
		return null;
	}
	const parts = ref.slice(FLAGSMITH_ENVELOPE_PREFIX.length).split(":");
	if (parts.length !== 4) {
		return null;
	}
	const [orgId, scopeId, keyVersionId, ciphertext] = parts;
	if (!orgId || !scopeId || !keyVersionId || !ciphertext) {
		return null;
	}
	return { orgId, scopeId, keyVersionId, ciphertext };
}

/**
 * Opens the sealed Flagsmith server key through miniKMS. Any failure — a
 * missing reference, a malformed envelope, or a KMS error — resolves to null so
 * the caller fails safe to default flag values.
 */
export class MiniKmsServerKeyProvider implements ServerKeyProvider {
	async getKey(): Promise<string | null> {
		const ref = config.FLAGSMITH_SERVER_KEY_REF;
		if (!ref) {
			return null;
		}
		const envelope = parseKeyEnvelope(ref);
		if (!envelope) {
			infoLogs("FLAGSMITH_SERVER_KEY_REF is not a sealed envelope; flags stay at defaults", LogTypes.ERROR, "FeatureFlags");
			return null;
		}
		try {
			const kms = await KMSClient.getInstance();
			const result = await kms.decrypt(
				envelope.orgId,
				envelope.scopeId,
				envelope.ciphertext,
				FLAGSMITH_KEY_AAD,
				envelope.keyVersionId,
			);
			const key = result.plaintext?.trim() ?? "";
			return key || null;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			// The message never contains key material — only the KMS error.
			infoLogs(`Flagsmith server key could not be opened: ${message}`, LogTypes.ERROR, "FeatureFlags");
			return null;
		}
	}
}

interface FlagsmithMultivariateOption {
	string_value?: unknown;
	percentage_allocation?: unknown;
}

interface FlagsmithFlag {
	key?: unknown;
	name?: unknown;
	description?: unknown;
	enabled?: unknown;
	default_variation?: unknown;
	multivariate_options?: unknown;
}

function variantName(option: FlagsmithMultivariateOption): string {
	const value = option.string_value;
	return typeof value === "string" ? value : "";
}

function variantWeight(option: FlagsmithMultivariateOption): number {
	const raw = option.percentage_allocation;
	const weight = typeof raw === "number" ? raw : Number(raw);
	return Number.isFinite(weight) && weight >= 0 ? weight : 0;
}

/** Maps one Flagsmith feature state onto our flag definition. Tolerant of missing fields. */
export function toFlagDefinition(raw: FlagsmithFlag): FlagDefinition | null {
	const key = typeof raw.key === "string" ? raw.key.trim() : "";
	if (!key) {
		return null;
	}
	const options = Array.isArray(raw.multivariate_options) ? (raw.multivariate_options as FlagsmithMultivariateOption[]) : [];
	const variants: FlagVariant[] = [];
	for (const option of options) {
		const name = variantName(option);
		if (name) {
			variants.push({ name, weight: variantWeight(option) });
		}
	}
	const kind: FlagKind = variants.length > 0 ? "multivariate" : "boolean";
	const defaultVariant = typeof raw.default_variation === "string" && raw.default_variation
		? raw.default_variation
		: (variants[0]?.name ?? null);
	return {
		key,
		name: typeof raw.name === "string" && raw.name ? raw.name : key,
		description: typeof raw.description === "string" ? raw.description : "",
		enabled: raw.enabled === true,
		kind,
		variants,
		default_variant: kind === "multivariate" ? defaultVariant : null,
	};
}

/**
 * Reads the flag catalogue from a self-hosted Flagsmith API with a hard timeout.
 * The server key only ever travels in the `X-Environment-Key` request header to
 * the internal Flagsmith address — it is never returned to callers.
 */
export class HttpFlagsmithClient implements FlagsmithClient {
	constructor(
		private readonly keyProvider: ServerKeyProvider,
		private readonly baseUrl: string = config.FLAGSMITH_API_URL,
		private readonly timeoutMs: number = config.FLAGSMITH_TIMEOUT_MS,
	) {}

	async listFlags(): Promise<FlagDefinition[]> {
		const key = await this.keyProvider.getKey();
		if (!key) {
			throw new FlagCatalogueUnavailableError("The Flagsmith server key is not configured.");
		}
		const url = `${this.baseUrl.replace(/\/+$/, "")}/api/v1/flags/`;
		const response = await fetch(url, {
			method: "GET",
			headers: {
				"X-Environment-Key": key,
				Accept: "application/json",
			},
			signal: AbortSignal.timeout(this.timeoutMs),
		}).catch((error: unknown) => {
			const message = error instanceof Error ? error.message : String(error);
			throw new FlagCatalogueUnavailableError(`Flagsmith is unreachable: ${message}`);
		});
		if (!response.ok) {
			throw new FlagCatalogueUnavailableError(`Flagsmith returned ${response.status}.`);
		}
		const payload = (await response.json().catch(() => null)) as { flags?: unknown } | null;
		const rows = Array.isArray(payload?.flags) ? (payload.flags as FlagsmithFlag[]) : [];
		return rows.map(toFlagDefinition).filter((definition): definition is FlagDefinition => definition !== null);
	}
}
