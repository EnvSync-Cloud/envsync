import { randomUUID } from "node:crypto";

import { DB, JsonValue } from "@/libs/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/libs/errors";
import { KMSClient } from "@/libs/kms/client";
import { assertSafeProviderUrl } from "@/helpers/provider-url";
import { AuditLogService } from "@/services/audit_log.service";
import { RoleService } from "@/services/role.service";
import { stepUpAuthorizeUrl } from "@/services/access-tree.service";

/**
 * AI Gateway management (Cut 14 Dec, Item 3).
 *
 * A gateway is an org-defined AI provider route: provider, allowed models,
 * optional custom or self-hosted base URL, optional project scope, a per-model
 * price table and an optional step-up gate. The provider key is sealed in
 * miniKMS at create time and is never returned after that — every response
 * carries at most a short display hint.
 */

export const AI_GATEWAY_KMS_SCOPE = "ai-gateway";

export type AiGatewayCaller = {
	userId: string;
	orgId: string;
	roleId: string;
	/** Set when the caller's token carries a live `elevated_until` claim (Atrium step-up). */
	elevatedUntil?: Date | null;
};

export type AiGatewayPriceInput = {
	model: string;
	input_per_million: number;
	output_per_million: number;
};

export type AiGatewayPricePublic = {
	model: string;
	input_per_million: string;
	output_per_million: string;
};

/** Safe shape: carries no key material of any kind. */
export type AiGatewayPublic = {
	id: string;
	org_id: string;
	app_id: string | null;
	name: string;
	provider: string;
	base_url: string | null;
	auth_group: string | null;
	step_up_required: boolean;
	allowed_models: string[];
	key_hint: string | null;
	daily_spend_cap: string | null;
	is_default: boolean;
	prices: AiGatewayPricePublic[];
	created_by: string;
	created_at: string;
	updated_at: string;
};

export type AiGatewayCreateInput = {
	name: string;
	provider: string;
	base_url?: string | null;
	auth_group?: string | null;
	step_up_required?: boolean;
	app_id?: string | null;
	allowed_models: string[];
	provider_key: string;
	daily_spend_cap: number | string;
	prices?: AiGatewayPriceInput[];
	is_default?: boolean;
};

const NAME_LIMIT = 200;
const MODELS_MAX = 200;
const MODEL_LIMIT = 200;

const PROVIDER_DEFAULT_BASE: Record<string, string> = {
	openai: "https://api.openai.com/v1",
	mistral: "https://api.mistral.ai/v1",
	openrouter: "https://openrouter.ai/api/v1",
	vercel: "https://ai-gateway.vercel.sh/v1",
};

/** Catalog ids that need an operator-supplied OpenAI-compatible https base URL. */
const PROVIDER_CUSTOM_BASE = [
	"anthropic",
	"google",
	"cohere",
	"bedrock",
	"vertex",
	"cloudflare",
	"litellm",
	"ollama",
	"vllm",
	"openai-compatible",
] as const;

export function providerCatalog(): Array<{ provider: string; base_url: string }> {
	return [
		...Object.entries(PROVIDER_DEFAULT_BASE).map(([provider, base_url]) => ({ provider, base_url })),
		...PROVIDER_CUSTOM_BASE.map(provider => ({ provider, base_url: "" })),
	];
}

function cleanName(value: unknown, field: string, limit = NAME_LIMIT): string {
	if (typeof value !== "string") throw new ValidationError(`${field} is required.`);
	const text = value.trim();
	if (!text || text.length > limit) {
		throw new ValidationError(`${field} must be between 1 and ${limit} characters.`);
	}
	return text;
}

function cleanOptional(value: unknown, field: string, limit = NAME_LIMIT): string | null {
	if (value === undefined || value === null || value === "") return null;
	return cleanName(value, field, limit);
}

function cleanModels(value: unknown): string[] {
	if (!Array.isArray(value)) throw new ValidationError("allowed_models must be an array.");
	if (value.length === 0) throw new ValidationError("allowed_models must not be empty.");
	if (value.length > MODELS_MAX) throw new ValidationError("allowed_models is too long.");
	const models = value.map(item => cleanName(item, "model", MODEL_LIMIT));
	return [...new Set(models)];
}

function cleanPrices(value: unknown): AiGatewayPriceInput[] {
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value)) throw new ValidationError("prices must be an array.");
	return value.map(item => {
		const row = (item ?? {}) as Record<string, unknown>;
		const model = cleanName(row.model, "price model", MODEL_LIMIT);
		const input = Number(row.input_per_million ?? 0);
		const output = Number(row.output_per_million ?? 0);
		if (!Number.isFinite(input) || input < 0 || !Number.isFinite(output) || output < 0) {
			throw new ValidationError("Prices must be non-negative numbers.");
		}
		return { model, input_per_million: input, output_per_million: output };
	});
}

function keyHint(key: string): string | null {
	return key.length >= 4 ? key.slice(-4) : null;
}

/** A spend cap must be a non-negative number; it is stored as numeric(18, 6). */
function cleanSpendCap(value: unknown): string {
	const num = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
	if (typeof num !== "number" || !Number.isFinite(num) || num < 0) {
		throw new ValidationError("daily_spend_cap must be a non-negative number.");
	}
	return num.toFixed(6);
}

/** Create requires a cap. A missing cap is a 422, never an unlimited gateway. */
function requiredSpendCap(value: unknown): string {
	if (value === undefined || value === null || value === "") {
		throw new ValidationError("daily_spend_cap is required.");
	}
	return cleanSpendCap(value);
}

/**
 * A positive daily cap cannot ship 0/0 rates: estimated_cost would stay 0
 * and the ceiling would never move. Extra unpriced models still fail at call
 * time with model_price_missing.
 */
function assertRealRatesForSpendCap(spendCap: string, prices: AiGatewayPriceInput[]): void {
	const cap = Number(spendCap);
	if (!Number.isFinite(cap) || cap <= 0) return;
	const real = prices.some(price => price.input_per_million > 0 && price.output_per_million > 0);
	if (!real) {
		throw new ValidationError(
			"A daily spend cap requires a real input and output price for at least one model.",
		);
	}
}

function hostOfUrl(url: URL): string {
	return url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
}

async function isAllowlisted(orgId: string, host: string): Promise<boolean> {
	const db = await DB.getInstance();
	const row = await db
		.selectFrom("ai_gateway_host_allowlist")
		.select("id")
		.where("org_id", "=", orgId)
		.where("host", "=", host)
		.executeTakeFirst();
	return Boolean(row);
}

/**
 * Validate a custom or self-hosted base URL. https only. Loopback, private,
 * link-local and cloud-metadata targets are rejected unless an admin has
 * allowlisted the exact host with Atrium step-up. Enforced when the URL is
 * stored and again before every outbound request.
 */
export async function assertGatewayBaseUrlAllowed(orgId: string, raw: string): Promise<URL> {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new ValidationError("base_url must be an absolute https URL.");
	}
	if (url.protocol !== "https:") {
		throw new ForbiddenError("base_url must use https.", "AI_GATEWAY_URL_BLOCKED");
	}
	if (url.username || url.password) {
		throw new ForbiddenError("base_url must not include credentials.", "AI_GATEWAY_URL_BLOCKED");
	}
	if (await isAllowlisted(orgId, hostOfUrl(url))) {
		return url;
	}
	// Throws ACCESS_URL_BLOCKED for loopback, private, link-local and metadata targets.
	await assertSafeProviderUrl(url.toString(), "base URL");
	return url;
}

async function hasAiPermission(
	caller: AiGatewayCaller,
	permission: "use_ai_gateway" | "manage_ai_gateway",
): Promise<boolean> {
	try {
		return await RoleService.checkPermission(caller.roleId, permission);
	} catch {
		// A missing role or an unreadable grant is a denial, not a pass.
		return false;
	}
}

async function requireManage(caller: AiGatewayCaller): Promise<void> {
	if (await hasAiPermission(caller, "manage_ai_gateway")) return;
	throw new ForbiddenError("Only a manager can configure AI gateways.", "AI_GATEWAY_FORBIDDEN");
}

/** Call path and read APIs. False when the role cannot be read. */
export async function callerCanUseAiGateway(caller: AiGatewayCaller): Promise<boolean> {
	return hasAiPermission(caller, "use_ai_gateway");
}

function requireElevated(caller: AiGatewayCaller): void {
	if (caller.elevatedUntil && caller.elevatedUntil.getTime() > Date.now()) return;
	const error = new ForbiddenError("Step-up authentication is required.", "STEP_UP_REQUIRED") as
		ForbiddenError & { authorize_url?: string };
	error.authorize_url = stepUpAuthorizeUrl();
	throw error;
}

export class AiGatewayService {
	public static async assertCanUse(caller: AiGatewayCaller): Promise<void> {
		if (await callerCanUseAiGateway(caller)) return;
		throw new ForbiddenError("You do not have permission to use AI gateways.", "AI_GATEWAY_FORBIDDEN");
	}

	public static async assertCanManage(caller: AiGatewayCaller): Promise<void> {
		await requireManage(caller);
	}

	public static async create(
		caller: AiGatewayCaller,
		input: AiGatewayCreateInput,
	): Promise<AiGatewayPublic> {
		await requireManage(caller);
		const name = cleanName(input.name, "name");
		const provider = cleanName(input.provider, "provider");
		const authGroup = cleanOptional(input.auth_group, "auth_group");
		const models = cleanModels(input.allowed_models);
		const prices = cleanPrices(input.prices);
		const spendCap = requiredSpendCap(input.daily_spend_cap);
		assertRealRatesForSpendCap(spendCap, prices);
		const providerKey = typeof input.provider_key === "string" ? input.provider_key.trim() : "";
		if (!providerKey) throw new ValidationError("provider_key is required.");

		let baseUrl: string | null = null;
		if (input.base_url !== undefined && input.base_url !== null && input.base_url !== "") {
			baseUrl = (await assertGatewayBaseUrlAllowed(caller.orgId, String(input.base_url))).toString();
		} else {
			const preset = PROVIDER_DEFAULT_BASE[provider.toLowerCase()];
			if (!preset) {
				throw new ValidationError("base_url is required for this provider.");
			}
			baseUrl = preset;
		}

		let appId: string | null = null;
		if (input.app_id !== undefined && input.app_id !== null && input.app_id !== "") {
			const db = await DB.getInstance();
			const app = await db
				.selectFrom("app")
				.select("id")
				.where("id", "=", String(input.app_id))
				.where("org_id", "=", caller.orgId)
				.executeTakeFirst();
			if (!app) throw new ValidationError("app_id is not a project of this organization.");
			appId = app.id;
		}

		const id = randomUUID();
		const kms = await KMSClient.getInstance();
		const sealed = await kms.encrypt(caller.orgId, AI_GATEWAY_KMS_SCOPE, providerKey, `ai-gateway:${id}`);

		const db = await DB.getInstance();
		const now = new Date();
		try {
			// The gateway row and its price rows commit in one transaction.
			await db.transaction().execute(async trx => {
				const existing = await trx
					.selectFrom("ai_gateway")
					.select("id")
					.where("org_id", "=", caller.orgId)
					.execute();
				const makeDefault = existing.length === 0 || input.is_default === true;
				if (makeDefault && existing.length > 0) {
					await trx
						.updateTable("ai_gateway")
						.set({ is_default: false, updated_at: now })
						.where("org_id", "=", caller.orgId)
						.where("is_default", "=", true)
						.execute();
				}
				await trx
					.insertInto("ai_gateway")
					.values({
						id,
						org_id: caller.orgId,
						app_id: appId,
						name,
						provider,
						base_url: baseUrl,
						auth_group: authGroup,
						step_up_required: input.step_up_required === true,
						allowed_models: new JsonValue(models) as unknown as string[],
						key_ciphertext: sealed.ciphertext,
						key_version_id: sealed.keyVersionId,
						key_hint: keyHint(providerKey),
						daily_spend_cap: spendCap,
						is_default: makeDefault,
						created_by: caller.userId,
						created_at: now,
						updated_at: now,
					})
					.execute();

				for (const price of prices) {
					await trx
						.insertInto("ai_gateway_price")
						.values({
							id: randomUUID(),
							gateway_id: id,
							model: price.model,
							input_per_million: price.input_per_million.toFixed(6),
							output_per_million: price.output_per_million.toFixed(6),
							created_at: now,
							updated_at: now,
						})
						.execute();
				}
			});
		} catch (error) {
			if (error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "23505") {
				throw new ConflictError("A gateway with this name already exists.");
			}
			throw error;
		}

		await AuditLogService.notifyAuditSystem({
			action: "ai_gateway_created",
			org_id: caller.orgId,
			user_id: caller.userId,
			message: `AI gateway created: ${name}`,
			// Metadata only: ids, names and prices. Never key material of any kind.
			details: { gateway_id: id, name, provider, daily_spend_cap: spendCap },
		});

		return this.get(caller.orgId, id);
	}

	public static async list(orgId: string): Promise<AiGatewayPublic[]> {
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("ai_gateway")
			.selectAll()
			.where("org_id", "=", orgId)
			.orderBy("created_at", "desc")
			.execute();
		return Promise.all(rows.map(row => this.toPublic(row)));
	}

	public static async get(orgId: string, id: string): Promise<AiGatewayPublic> {
		const row = await this.getRow(orgId, id);
		return this.toPublic(row);
	}

	public static async update(
		caller: AiGatewayCaller,
		orgId: string,
		id: string,
		input: Partial<AiGatewayCreateInput>,
	): Promise<AiGatewayPublic> {
		await requireManage(caller);
		const row = await this.getRow(orgId, id);
		const db = await DB.getInstance();
		const patch: Record<string, unknown> = { updated_at: new Date() };

		if (input.name !== undefined) patch.name = cleanName(input.name, "name");
		if (input.provider !== undefined) patch.provider = cleanName(input.provider, "provider");
		if (input.auth_group !== undefined) patch.auth_group = cleanOptional(input.auth_group, "auth_group");
		if (input.step_up_required !== undefined) patch.step_up_required = input.step_up_required === true;
		if (input.allowed_models !== undefined) {
			patch.allowed_models = new JsonValue(cleanModels(input.allowed_models)) as unknown as string[];
		}
		if (input.base_url !== undefined) {
			if (input.base_url === null || input.base_url === "") {
				patch.base_url = row.base_url;
			} else {
				patch.base_url = (await assertGatewayBaseUrlAllowed(orgId, String(input.base_url))).toString();
			}
		}
		if (input.app_id !== undefined) {
			if (input.app_id === null || input.app_id === "") {
				patch.app_id = null;
			} else {
				const app = await db
					.selectFrom("app")
					.select("id")
					.where("id", "=", String(input.app_id))
					.where("org_id", "=", orgId)
					.executeTakeFirst();
				if (!app) throw new ValidationError("app_id is not a project of this organization.");
				patch.app_id = app.id;
			}
		}
		if (input.daily_spend_cap !== undefined) {
			patch.daily_spend_cap = cleanSpendCap(input.daily_spend_cap);
		}
		if (input.is_default === true) {
			patch.is_default = true;
		}
		if (typeof input.provider_key === "string" && input.provider_key.trim()) {
			const kms = await KMSClient.getInstance();
			const sealed = await kms.encrypt(
				orgId,
				AI_GATEWAY_KMS_SCOPE,
				input.provider_key.trim(),
				`ai-gateway:${id}`,
			);
			patch.key_ciphertext = sealed.ciphertext;
			patch.key_version_id = sealed.keyVersionId;
			patch.key_hint = keyHint(input.provider_key.trim());
		}

		// The gateway row and its price rows commit in one transaction.
		await db.transaction().execute(async trx => {
			if (input.prices !== undefined || input.daily_spend_cap !== undefined) {
				const nextCap = typeof patch.daily_spend_cap === "string"
					? patch.daily_spend_cap
					: row.daily_spend_cap === null || row.daily_spend_cap === undefined
						? "0"
						: String(row.daily_spend_cap);
				let nextPrices: AiGatewayPriceInput[];
				if (input.prices !== undefined) {
					nextPrices = cleanPrices(input.prices);
				} else {
					const existingPrices = await trx
						.selectFrom("ai_gateway_price")
						.select(["model", "input_per_million", "output_per_million"])
						.where("gateway_id", "=", id)
						.execute();
					nextPrices = existingPrices.map(price => ({
						model: price.model,
						input_per_million: Number(price.input_per_million),
						output_per_million: Number(price.output_per_million),
					}));
				}
				assertRealRatesForSpendCap(nextCap, nextPrices);
			}
			if (input.is_default === true) {
				await trx
					.updateTable("ai_gateway")
					.set({ is_default: false, updated_at: new Date() })
					.where("org_id", "=", orgId)
					.where("is_default", "=", true)
					.where("id", "!=", id)
					.execute();
			}
			await trx.updateTable("ai_gateway").set(patch).where("id", "=", id).execute();

			if (input.prices !== undefined) {
				const prices = cleanPrices(input.prices);
				await trx.deleteFrom("ai_gateway_price").where("gateway_id", "=", id).execute();
				const now = new Date();
				for (const price of prices) {
					await trx
						.insertInto("ai_gateway_price")
						.values({
							id: randomUUID(),
							gateway_id: id,
							model: price.model,
							input_per_million: price.input_per_million.toFixed(6),
							output_per_million: price.output_per_million.toFixed(6),
							created_at: now,
							updated_at: now,
						})
						.execute();
				}
			}
		});

		await AuditLogService.notifyAuditSystem({
			action: "ai_gateway_updated",
			org_id: orgId,
			user_id: caller.userId,
			message: `AI gateway updated: ${row.name}`,
			// Metadata only: ids and names. Never key material of any kind.
			details: { gateway_id: id, name: row.name },
		});

		return this.get(orgId, id);
	}

	public static async remove(caller: AiGatewayCaller, orgId: string, id: string): Promise<void> {
		await requireManage(caller);
		const row = await this.getRow(orgId, id);
		const db = await DB.getInstance();
		// Prices and the gateway row must commit together. A prices-only write
		// leaves a connected-looking gateway that BYOK and the proxy refuse.
		await db.transaction().execute(async trx => {
			const nextDefault = row.is_default === true
				? await trx
					.selectFrom("ai_gateway")
					.select("id")
					.where("org_id", "=", orgId)
					.where("id", "!=", id)
					.orderBy("created_at", "asc")
					.orderBy("id", "asc")
					.executeTakeFirst()
				: undefined;
			await trx.deleteFrom("ai_gateway_price").where("gateway_id", "=", id).execute();
			await trx.deleteFrom("ai_gateway").where("id", "=", id).execute();
			if (nextDefault) {
				await trx
					.updateTable("ai_gateway")
					.set({ is_default: true, updated_at: new Date() })
					.where("id", "=", nextDefault.id)
					.execute();
			}
		});
		await AuditLogService.notifyAuditSystem({
			action: "ai_gateway_deleted",
			org_id: orgId,
			user_id: caller.userId,
			message: `AI gateway deleted: ${row.name}`,
			// Metadata only: ids and names. Never key material of any kind.
			details: { gateway_id: id, name: row.name },
		});
	}

	/**
	 * Allowlist a base-URL host (for self-hosted models on private networks).
	 * Requires Atrium step-up; there is no local step-up grant.
	 */
	public static async addAllowlistHost(caller: AiGatewayCaller, rawHost: string): Promise<{ host: string }> {
		await requireManage(caller);
		requireElevated(caller);
		const host = String(rawHost ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/:\d+$/, "");
		if (!host || /[\s/\\]/.test(host)) throw new ValidationError("host must be a hostname.");
		const db = await DB.getInstance();
		const existing = await db
			.selectFrom("ai_gateway_host_allowlist")
			.select("id")
			.where("org_id", "=", caller.orgId)
			.where("host", "=", host)
			.executeTakeFirst();
		if (!existing) {
			await db
				.insertInto("ai_gateway_host_allowlist")
				.values({
					id: randomUUID(),
					org_id: caller.orgId,
					host,
					created_by: caller.userId,
					created_at: new Date(),
				})
				.execute();
		}
		await AuditLogService.notifyAuditSystem({
			action: "ai_gateway_allowlist_host_added",
			org_id: caller.orgId,
			user_id: caller.userId,
			message: `AI gateway host allowlisted: ${host}`,
			// Metadata only: the host name. Never key material of any kind.
			details: { host },
		});
		return { host };
	}

	public static async removeAllowlistHost(caller: AiGatewayCaller, rawHost: string): Promise<void> {
		await requireManage(caller);
		const host = String(rawHost ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/:\d+$/, "");
		if (!host || /[\s/\\]/.test(host)) throw new ValidationError("host must be a hostname.");
		const db = await DB.getInstance();
		await db
			.deleteFrom("ai_gateway_host_allowlist")
			.where("org_id", "=", caller.orgId)
			.where("host", "=", host)
			.execute();
		await AuditLogService.notifyAuditSystem({
			action: "ai_gateway_allowlist_host_removed",
			org_id: caller.orgId,
			user_id: caller.userId,
			message: `AI gateway host allowlist removed: ${host}`,
			details: { host },
		});
	}

	public static async listAllowlistHosts(orgId: string): Promise<string[]> {
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("ai_gateway_host_allowlist")
			.select("host")
			.where("org_id", "=", orgId)
			.orderBy("host", "asc")
			.execute();
		return rows.map(row => row.host);
	}

	/** Read the sealed provider key. Internal: never surfaced over HTTP. */
	public static async readProviderKey(orgId: string, gatewayId: string): Promise<string> {
		const row = await this.getRow(orgId, gatewayId);
		const kms = await KMSClient.getInstance();
		const opened = await kms.decrypt(
			orgId,
			AI_GATEWAY_KMS_SCOPE,
			row.key_ciphertext,
			`ai-gateway:${gatewayId}`,
			row.key_version_id,
		);
		return opened.plaintext;
	}

	/**
	 * One committed gateway row and its prices. Decrypt only through openKey().
	 * URL, model policy, and ciphertext come from that row, so a rotation cannot
	 * pair a new bearer with the previous endpoint.
	 */
	public static async readInvocation(
		orgId: string,
		gatewayId: string,
	): Promise<{ gateway: AiGatewayPublic; openKey: () => Promise<string> } | null> {
		const db = await DB.getInstance();
		const snapshot = await db.transaction().setIsolationLevel("repeatable read").execute(async trx => {
			const row = await trx
				.selectFrom("ai_gateway")
				.selectAll()
				.where("org_id", "=", orgId)
				.where("id", "=", gatewayId)
				.executeTakeFirst();
			if (!row) return null;
			const prices = await trx
				.selectFrom("ai_gateway_price")
				.select(["model", "input_per_million", "output_per_million"])
				.where("gateway_id", "=", row.id)
				.orderBy("model", "asc")
				.execute();
			return { row, prices };
		});
		if (!snapshot) return null;
		const gateway = await this.toPublic(snapshot.row, snapshot.prices);
		const ciphertext = snapshot.row.key_ciphertext;
		const keyVersionId = snapshot.row.key_version_id;
		const id = snapshot.row.id;
		return {
			gateway,
			openKey: async () => {
				const kms = await KMSClient.getInstance();
				const opened = await kms.decrypt(
					orgId,
					AI_GATEWAY_KMS_SCOPE,
					ciphertext,
					`ai-gateway:${id}`,
					keyVersionId,
				);
				return opened.plaintext;
			},
		};
	}

	private static async getRow(orgId: string, id: string) {
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("ai_gateway")
			.selectAll()
			.where("org_id", "=", orgId)
			.where("id", "=", id)
			.executeTakeFirst();
		if (!row) throw new NotFoundError("Gateway not found.");
		return row;
	}

	private static async toPublic(row: {
		id: string;
		org_id: string;
		app_id: string | null;
		name: string;
		provider: string;
		base_url: string | null;
		auth_group: string | null;
		step_up_required: boolean;
		allowed_models: unknown;
		key_hint: string | null;
		daily_spend_cap: string | null;
		is_default?: boolean;
		created_by: string;
		created_at: Date;
		updated_at: Date;
	}, knownPrices?: Array<{
		model: string;
		input_per_million: string | number;
		output_per_million: string | number;
	}>): Promise<AiGatewayPublic> {
		let prices = knownPrices;
		if (!prices) {
			const db = await DB.getInstance();
			prices = await db
				.selectFrom("ai_gateway_price")
				.select(["model", "input_per_million", "output_per_million"])
				.where("gateway_id", "=", row.id)
				.orderBy("model", "asc")
				.execute();
		}
		let models: string[] = [];
		if (Array.isArray(row.allowed_models)) models = row.allowed_models as string[];
		else if (typeof row.allowed_models === "string") {
			try {
				const parsed = JSON.parse(row.allowed_models);
				if (Array.isArray(parsed)) models = parsed;
			} catch {
				models = [];
			}
		}
		return {
			id: row.id,
			org_id: row.org_id,
			app_id: row.app_id,
			name: row.name,
			provider: row.provider,
			base_url: row.base_url,
			auth_group: row.auth_group,
			step_up_required: row.step_up_required === true,
			allowed_models: models,
			key_hint: row.key_hint,
			daily_spend_cap: row.daily_spend_cap === null || row.daily_spend_cap === undefined
				? null
				: String(row.daily_spend_cap),
			is_default: row.is_default === true,
			prices: prices.map(price => ({
				model: price.model,
				input_per_million: String(price.input_per_million),
				output_per_million: String(price.output_per_million),
			})),
			created_by: row.created_by,
			created_at: row.created_at.toISOString(),
			updated_at: row.updated_at.toISOString(),
		};
	}
}
