import { AppError } from "@/libs/errors";
import { KMSClient } from "@/libs/kms/client";
import { decryptWithMachineSession } from "@/libs/kms/machine-session";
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

/** Trait posted on a Flagsmith identity so plan segments can match. */
export type FlagTrait = {
	trait_key: string;
	trait_value: string;
};

export interface FlagEvaluation {
	enabled: boolean;
	variant: string | null;
	defaulted: boolean;
}

/**
 * The flag catalogue source. Only ever returns flag definitions; it never
 * returns the Flagsmith server key or any other secret.
 *
 * `evaluateIdentity` resolves flags for one org id. `null` means the response
 * was the legacy weighted catalogue and the caller may bucket locally.
 * A returned map, including an empty one, is final. The user id is not sent.
 */
export interface FlagsmithClient {
	listFlags(): Promise<FlagDefinition[]>;
	evaluateIdentity?(
		identityId: string,
		traits?: FlagTrait[],
	): Promise<Record<string, FlagEvaluation> | null>;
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

/** Hard deadline around Flagsmith work, including local trait lookups. */
export async function withFlagsmithDeadline<T>(
	work: Promise<T>,
	timeoutMs: number = config.FLAGSMITH_TIMEOUT_MS,
): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const deadline = new Promise<never>((_, reject) => {
		timer = setTimeout(
			() => reject(new FlagCatalogueUnavailableError("Flag evaluation timed out.")),
			timeoutMs,
		);
	});
	try {
		return await Promise.race([work, deadline]);
	} finally {
		if (timer !== undefined) {
			clearTimeout(timer);
		}
		work.catch(() => undefined);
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

function minikmsDpopMode(): "off" | "monitor" | "enforce" {
	const mode = config.MINIKMS_DPOP_MODE;
	return mode === "monitor" || mode === "enforce" ? mode : "off";
}

function isMachineSessionRpcMissing(error: unknown): boolean {
	return error instanceof AppError && error.code === "MINIKMS_MACHINE_SESSION_UNAVAILABLE";
}

function allowsBootstrapFlagsmithDecrypt(): boolean {
	const mode = minikmsDpopMode();
	return mode === "off" || mode === "monitor";
}

/**
 * Opens the sealed Flagsmith server key through miniKMS with a machine
 * (workload) session. KindService bootstrap Decrypt requires user DPoP under
 * `MINIKMS_DPOP_MODE=enforce`. A KindMachine session is bound to this envelope's
 * scope and does not require a user proof. Tenant Decrypt still uses the
 * inbound-proof path.
 *
 * When IssueMachineSession is missing (older sidecar) and DPoP is off or
 * monitor, open the same FLAGSMITH_SERVER_KEY_REF envelope with bootstrap
 * Decrypt. Enforce stays fail-closed. Other KMS errors do not fall back.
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
			const result = await decryptWithMachineSession(
				envelope.orgId,
				envelope.scopeId,
				envelope.ciphertext,
				FLAGSMITH_KEY_AAD,
				envelope.keyVersionId,
			);
			const key = result.plaintext?.trim() ?? "";
			return key || null;
		} catch (error) {
			if (isMachineSessionRpcMissing(error) && allowsBootstrapFlagsmithDecrypt()) {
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
				} catch (fallbackError) {
					const message = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
					infoLogs(`Flagsmith server key could not be opened: ${message}`, LogTypes.ERROR, "FeatureFlags");
					return null;
				}
			}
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

interface FlagsmithFeature {
	name?: unknown;
	type?: unknown;
}

interface FlagsmithFlag {
	key?: unknown;
	name?: unknown;
	description?: unknown;
	enabled?: unknown;
	default_variation?: unknown;
	multivariate_options?: unknown;
	feature?: unknown;
	variant?: unknown;
	/** Remote config. Parsed only so callers can pass SDK rows; never copied onto a flag. */
	feature_state_value?: unknown;
}

const MAX_SERVER_KEY_LENGTH = 512;
const MAX_IDENTITY_LENGTH = 512;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

function hasControlChars(value: string): boolean {
	return CONTROL_CHARS.test(value);
}

/** Rejects a server key that could inject a header or is too long to send. */
export function assertUsableServerKey(key: string): string {
	const trimmed = key.trim();
	if (!trimmed || trimmed.length > MAX_SERVER_KEY_LENGTH || hasControlChars(trimmed)) {
		throw new FlagCatalogueUnavailableError("The Flagsmith server key is not usable.");
	}
	return trimmed;
}

/**
 * Flagsmith runs on the internal network. Allow http and https only, with no
 * userinfo, query, or fragment. Private hosts stay allowed (`flagsmith` on the overlay).
 */
export function assertSafeFlagsmithBaseUrl(baseUrl: string): string {
	let parsed: URL;
	try {
		parsed = new URL(baseUrl);
	} catch {
		throw new FlagCatalogueUnavailableError("Flagsmith API URL is not allowed.");
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new FlagCatalogueUnavailableError("Flagsmith API URL is not allowed.");
	}
	if (parsed.username || parsed.password || parsed.search || parsed.hash) {
		throw new FlagCatalogueUnavailableError("Flagsmith API URL is not allowed.");
	}
	const path = parsed.pathname.replace(/\/+$/, "");
	return `${parsed.origin}${path}`;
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

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

function featureOf(raw: FlagsmithFlag): FlagsmithFeature | null {
	if (isRecord(raw.feature)) return raw.feature as FlagsmithFeature;
	return null;
}

function flagKeyOf(raw: FlagsmithFlag): string {
	const feature = featureOf(raw);
	const fromFeature = feature && typeof feature.name === "string" ? feature.name.trim() : "";
	if (fromFeature) return fromFeature;
	return typeof raw.key === "string" ? raw.key.trim() : "";
}

/**
 * Maps one Flagsmith feature state onto our flag definition.
 * Accepts the legacy `{ key, multivariate_options }` row and the SDK row
 * `{ feature: { name, type }, enabled }`. Remote config (`feature_state_value`) is ignored.
 */
export function toFlagDefinition(raw: FlagsmithFlag): FlagDefinition | null {
	if (!raw || typeof raw !== "object") return null;
	const key = flagKeyOf(raw);
	if (!key || hasControlChars(key)) return null;
	const options = Array.isArray(raw.multivariate_options)
		? (raw.multivariate_options as FlagsmithMultivariateOption[])
		: [];
	const variants: FlagVariant[] = [];
	for (const option of options) {
		const name = variantName(option);
		if (name && !hasControlChars(name)) {
			variants.push({ name, weight: variantWeight(option) });
		}
	}
	const feature = featureOf(raw);
	const featureType = feature && typeof feature.type === "string" ? feature.type.toUpperCase() : "";
	const kind: FlagKind = variants.length > 0 || featureType === "MULTIVARIATE" ? "multivariate" : "boolean";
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

function isIdentityFlagRow(row: unknown): boolean {
	if (!isRecord(row)) return false;
	if ("variant" in row) return true;
	return isRecord(row.feature);
}

function isLegacyFlagRow(row: unknown): boolean {
	if (!isRecord(row) || isIdentityFlagRow(row)) return false;
	return typeof row.key === "string" && row.key.trim().length > 0;
}

/** Stand-in catalogue the tests serve: `{ flags: [{ key, multivariate_options }] }`. */
function isLegacyWeightedCatalogue(payload: unknown): boolean {
	if (!isRecord(payload) || "identifier" in payload || !Array.isArray(payload.flags)) return false;
	if (payload.flags.some(row => isIdentityFlagRow(row))) return false;
	return payload.flags.every(row => isLegacyFlagRow(row));
}

function isIdentityDocument(payload: unknown): payload is Record<string, unknown> {
	if (!isRecord(payload)) return false;
	if ("identifier" in payload) return true;
	return Array.isArray(payload.flags) && payload.flags.some(row => isIdentityFlagRow(row));
}

function variantOf(raw: FlagsmithFlag): string | null {
	if (typeof raw.variant !== "string") return null;
	const variant = raw.variant.trim();
	if (!variant || hasControlChars(variant)) return null;
	return variant;
}

export function parseIdentityFlagStates(
	payload: unknown,
): Record<string, { enabled: boolean; value: string | null }> | null {
	if (!isIdentityDocument(payload)) return null;
	const rows = Array.isArray(payload.flags) ? payload.flags : [];
	const states: Record<string, { enabled: boolean; value: string | null }> = {};
	for (const row of rows) {
		if (!isRecord(row)) continue;
		const raw = row as FlagsmithFlag;
		const key = flagKeyOf(raw);
		if (!key || hasControlChars(key)) continue;
		const value = raw.feature_state_value;
		states[key] = {
			enabled: raw.enabled === true,
			value: value == null ? null : typeof value === "string" ? value : String(value),
		};
	}
	return states;
}

function toIdentityEvaluation(row: unknown): { key: string; evaluation: FlagEvaluation } | null {
	if (!isRecord(row)) return null;
	const raw = row as FlagsmithFlag;
	const key = flagKeyOf(raw);
	if (!key || hasControlChars(key)) return null;
	return {
		key,
		evaluation: {
			enabled: raw.enabled === true,
			// Identity `variant` only. `feature_state_value` is remote config and stays server-side.
			variant: variantOf(raw),
			defaulted: false,
		},
	};
}

/**
 * Reads a Flagsmith SDK identity document.
 * Returns null for the legacy weighted catalogue so the caller can bucket locally.
 * An empty document is a successful empty evaluation.
 */
export function parseIdentityEvaluations(payload: unknown): Record<string, FlagEvaluation> | null {
	if (isRecord(payload) && Object.keys(payload).length === 0) return {};
	if (isLegacyWeightedCatalogue(payload)) return null;
	if (!isIdentityDocument(payload)) {
		throw new FlagCatalogueUnavailableError("Flagsmith returned an unexpected identity document.");
	}
	const rows = Array.isArray(payload.flags) ? payload.flags : [];
	const evaluations: Record<string, FlagEvaluation> = {};
	for (const row of rows) {
		const parsed = toIdentityEvaluation(row);
		if (parsed) evaluations[parsed.key] = parsed.evaluation;
	}
	return evaluations;
}

function catalogueRows(payload: unknown): FlagsmithFlag[] {
	if (Array.isArray(payload)) return payload as FlagsmithFlag[];
	if (isRecord(payload) && Array.isArray(payload.flags)) return payload.flags as FlagsmithFlag[];
	throw new FlagCatalogueUnavailableError("Flagsmith returned an unexpected catalogue.");
}

/**
 * Reads flags from a self-hosted Flagsmith API with a hard timeout.
 * The server key only travels in the `X-Environment-Key` header, and redirects
 * are refused so that header cannot be forwarded. Callers never receive the key.
 */
export class HttpFlagsmithClient implements FlagsmithClient {
	constructor(
		private readonly keyProvider: ServerKeyProvider,
		private readonly baseUrl: string = config.FLAGSMITH_API_URL,
		private readonly timeoutMs: number = config.FLAGSMITH_TIMEOUT_MS,
	) {}

	async listFlags(): Promise<FlagDefinition[]> {
		const payload = await this.request("/api/v1/flags/");
		return catalogueRows(payload)
			.map(row => toFlagDefinition(row))
			.filter((definition): definition is FlagDefinition => definition !== null);
	}

	/**
	 * Server-side entitlement read. Includes remote-config values.
	 * `GET /api/feature_flag` does not use this method.
	 */
	async readIdentityStates(
		identityId: string,
		traits?: FlagTrait[],
	): Promise<Record<string, { enabled: boolean; value: string | null }> | null> {
		const payload = await this.postIdentity(identityId, traits);
		return parseIdentityFlagStates(payload);
	}

	async evaluateIdentity(
		identityId: string,
		traits?: FlagTrait[],
	): Promise<Record<string, FlagEvaluation> | null> {
		const payload = await this.postIdentity(identityId, traits);
		return parseIdentityEvaluations(payload);
	}

	private identityTraits(identityId: string, traits?: FlagTrait[]): FlagTrait[] {
		if (traits && traits.length > 0) return traits;
		return [{ trait_key: "org_id", trait_value: identityId }];
	}

	private async postIdentity(identityId: string, traits?: FlagTrait[]): Promise<unknown> {
		if (!identityId || identityId.length > MAX_IDENTITY_LENGTH || hasControlChars(identityId)) {
			throw new FlagCatalogueUnavailableError("Flag identity is not usable.");
		}
		return this.request(`/api/v1/identities/?identifier=${encodeURIComponent(identityId)}`, {
			method: "POST",
			json: {
				identifier: identityId,
				traits: this.identityTraits(identityId, traits),
			},
		});
	}

	private async request(pathAndQuery: string, init?: { method?: "GET" | "POST"; json?: unknown }): Promise<unknown> {
		const key = await this.keyProvider.getKey();
		if (!key) {
			throw new FlagCatalogueUnavailableError("The Flagsmith server key is not configured.");
		}
		const usableKey = assertUsableServerKey(key);
		const base = assertSafeFlagsmithBaseUrl(this.baseUrl);
		const headers: Record<string, string> = {
			"X-Environment-Key": usableKey,
			Accept: "application/json",
		};
		let body: string | undefined;
		if (init?.json !== undefined) {
			headers["Content-Type"] = "application/json";
			body = JSON.stringify(init.json);
		}
		let response: Response;
		try {
			response = await fetch(`${base}${pathAndQuery}`, {
				method: init?.method ?? "GET",
				redirect: "error",
				headers,
				body,
				signal: AbortSignal.timeout(this.timeoutMs),
			});
		} catch {
			throw new FlagCatalogueUnavailableError("Flagsmith is unreachable.");
		}
		if (!response.ok) {
			throw new FlagCatalogueUnavailableError(`Flagsmith returned ${response.status}.`);
		}
		try {
			return await response.json();
		} catch {
			throw new FlagCatalogueUnavailableError("Flagsmith returned an unreadable response.");
		}
	}
}
