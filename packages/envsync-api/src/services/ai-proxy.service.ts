import { DB } from "@/libs/db";
import { ForbiddenError, NotFoundError, ValidationError } from "@/libs/errors";
import {
	assertGatewayBaseUrlAllowed,
	AiGatewayService,
	callerCanUseAiGateway,
	type AiGatewayCaller,
} from "@/services/ai-gateway.service";
import { AiUsageService, estimateCost, type AiUsageIdentity } from "@/services/ai-usage.service";
import { RoleService } from "@/services/role.service";
import { safeProviderFetch, type ProviderFetchInit } from "@/helpers/provider-url";
import { stepUpAuthorizeUrl } from "@/services/access-tree.service";

/**
 * Gateway call path (Cut 14 Dec, Item 3): POST /api/ai/v1/chat/completions.
 *
 * EnvSync attaches the sealed provider key and forwards the request to the
 * gateway's upstream. The caller never receives the key. Policy checks —
 * project scope, auth group, step-up, allowed model, safe base URL — run
 * before any outbound request, and every call (allowed or denied) writes one
 * metadata-only usage row. No prompt or response content is ever stored.
 */

export type AiChatCaller = AiGatewayCaller & {
	identity: AiUsageIdentity;
	roleName: string;
};

export type AiChatResult = {
	status: number;
	body: Record<string, unknown>;
};

type ProviderFetch = (url: string, init: ProviderFetchInit) => Promise<Response>;

let providerFetch: ProviderFetch = (url, init) => fetch(url, init);

export function setAiProviderFetchForTests(next: ProviderFetch | null) {
	providerFetch = next ?? ((url, init) => fetch(url, init));
}

const CHAT_TAIL = "/chat/completions";

function completionsUrl(baseUrl: string): string {
	const trimmed = baseUrl.trim().replace(/\/+$/, "");
	if (trimmed.endsWith(CHAT_TAIL)) return trimmed;
	return `${trimmed}${CHAT_TAIL}`;
}

function readTokenUsage(payload: unknown): { input: number; output: number } {
	const usage = (payload as { usage?: Record<string, unknown> } | null)?.usage;
	if (!usage || typeof usage !== "object") return { input: 0, output: 0 };
	const input = Number(usage.prompt_tokens ?? usage.input_tokens ?? 0);
	const output = Number(usage.completion_tokens ?? usage.output_tokens ?? 0);
	return {
		input: Number.isFinite(input) && input > 0 ? input : 0,
		output: Number.isFinite(output) && output > 0 ? output : 0,
	};
}

async function loadPrices(gatewayId: string) {
	const db = await DB.getInstance();
	return db
		.selectFrom("ai_gateway_price")
		.select(["model", "input_per_million", "output_per_million"])
		.where("gateway_id", "=", gatewayId)
		.execute();
}

function redactValue(value: unknown, needle: string): unknown {
	if (typeof value === "string") {
		return needle.length > 0 && value.includes(needle) ? value.split(needle).join("[redacted]") : value;
	}
	if (Array.isArray(value)) return value.map(item => redactValue(item, needle));
	if (value && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
			const safeKey = needle.length > 0 && key.includes(needle) ? key.split(needle).join("[redacted]") : key;
			out[safeKey] = redactValue(inner, needle);
		}
		return out;
	}
	return value;
}

/** Drop the provider key from an upstream JSON body. Fail closed if it is still present. */
function responseWithoutProviderKey(payload: unknown, providerKey: string): Record<string, unknown> {
	if (!payload || typeof payload !== "object") return {};
	const needle = providerKey.trim();
	try {
		const redacted = redactValue(payload, needle);
		if (!redacted || typeof redacted !== "object") return {};
		if (needle.length >= 4 && JSON.stringify(redacted).includes(needle)) return {};
		return redacted as Record<string, unknown>;
	} catch {
		return {};
	}
}

function deny(
	reason: string,
	error: string,
	code: string,
	extra: Record<string, unknown> = {},
): { reason: string; result: AiChatResult } {
	return {
		reason,
		result: {
			status: 403,
			body: { error, code, ...extra },
		},
	};
}

export class AiProxyService {
	/**
	 * Resolve the gateway for a call: explicit id or name (x-envsync-gateway
	 * header), else the org's sole gateway.
	 */
	static async resolveGateway(orgId: string, ref: string | null) {
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("ai_gateway")
			.selectAll()
			.where("org_id", "=", orgId)
			.execute();
		const needle = (ref ?? "").trim();
		if (needle) {
			const match = rows.find(row => row.id === needle || row.name === needle);
			if (!match) throw new NotFoundError("Gateway not found.");
			return match;
		}
		if (rows.length === 1 && rows[0]) return rows[0];
		throw new ValidationError("x-envsync-gateway must name a gateway.");
	}

	public static async chatCompletions(
		caller: AiChatCaller,
		ref: string | null,
		body: Record<string, unknown>,
	): Promise<AiChatResult> {
		const model = typeof body.model === "string" ? body.model.trim() : "";
		const identity = caller.identity;

		// Default-deny. A role without use_ai_gateway never reaches the provider.
		if (!(await callerCanUseAiGateway(caller))) {
			await AiUsageService.record({
				orgId: caller.orgId,
				gatewayId: null,
				identity,
				provider: "unknown",
				model: model || "unknown",
				inputTokens: 0,
				outputTokens: 0,
				latencyMs: 0,
				status: "denied",
				decisionReason: "permission_denied",
				estimatedCost: "0.000000",
			});
			return {
				status: 403,
				body: {
					error: "You do not have permission to use AI gateways.",
					code: "ai_gateway_forbidden",
				},
			};
		}

		let gateway: Awaited<ReturnType<typeof AiProxyService.resolveGateway>> | null = null;
		try {
			gateway = await AiProxyService.resolveGateway(caller.orgId, ref);
		} catch {
			gateway = null;
		}
		if (!gateway) {
			await AiUsageService.record({
				orgId: caller.orgId,
				gatewayId: null,
				identity,
				provider: "unknown",
				model: model || "unknown",
				inputTokens: 0,
				outputTokens: 0,
				latencyMs: 0,
				status: "denied",
				decisionReason: "gateway_not_found",
				estimatedCost: "0.000000",
			});
			return {
				status: 404,
				body: { error: "Gateway not found.", code: "gateway_not_found" },
			};
		}

		const denied = async (decision: { reason: string; result: AiChatResult }) => {
			await AiUsageService.record({
				orgId: caller.orgId,
				gatewayId: gateway ? gateway.id : null,
				identity,
				provider: gateway ? gateway.provider : "unknown",
				model: model || "unknown",
				inputTokens: 0,
				outputTokens: 0,
				latencyMs: 0,
				status: "denied",
				decisionReason: decision.reason,
				estimatedCost: "0.000000",
			});
			return decision.result;
		};

		// Project scope: an identity of another project gets 403.
		if (gateway.app_id && identity.appId && identity.appId !== gateway.app_id) {
			return denied(deny("project_mismatch", "This gateway is scoped to another project.", "ai_gateway_forbidden"));
		}

		// Auth group gate: managers and admins pass; otherwise the role must match.
		if (gateway.auth_group) {
			const manages = await RoleService.checkPermission(caller.roleId, "manage_ai_gateway").catch(
				() => false,
			);
			if (!manages && caller.roleName !== gateway.auth_group) {
				return denied(deny("auth_group_denied", "Your auth group may not use this gateway.", "ai_gateway_forbidden"));
			}
		}

		// Step-up gate: Atrium re-login elevation only. No local grant exists.
		if (gateway.step_up_required) {
			const elevated = Boolean(caller.elevatedUntil && caller.elevatedUntil.getTime() > Date.now());
			if (!elevated) {
				return denied(
					deny("step_up_required", "Step-up authentication is required.", "STEP_UP_REQUIRED", {
						authorize_url: stepUpAuthorizeUrl(),
					}),
				);
			}
		}

		// Model policy: a model not allowed returns 403 and is never forwarded.
		const allowedModels = Array.isArray(gateway.allowed_models) ? (gateway.allowed_models as string[]) : [];
		if (!model || !allowedModels.includes(model)) {
			return denied(deny("model_not_allowed", "The requested model is not allowed.", "model_not_allowed"));
		}

		// Base URL safety runs again before any outbound request.
		let target: URL;
		try {
			target = await assertGatewayBaseUrlAllowed(caller.orgId, gateway.base_url ?? "");
		} catch (error) {
			const message = error instanceof Error ? error.message : "The base URL is not allowed.";
			const code = error instanceof ForbiddenError ? error.code : "AI_GATEWAY_URL_BLOCKED";
			return denied(deny("url_blocked", message, code));
		}

		let providerKey: string;
		try {
			providerKey = await AiGatewayService.readProviderKey(caller.orgId, gateway.id);
		} catch {
			return denied(deny("key_unavailable", "The provider key could not be read.", "ai_gateway_key_error"));
		}

		const started = Date.now();
		let upstreamStatus = 502;
		let payload: unknown = null;
		try {
			const url = completionsUrl(target.toString());
			const init: RequestInit = {
				method: "POST",
				headers: {
					"content-type": "application/json",
					authorization: `Bearer ${providerKey}`,
				},
				body: JSON.stringify(body),
				redirect: "manual",
			};
			const allowlisted = await AiProxyService.hostAllowlisted(caller.orgId, target.hostname);
			const response = allowlisted
				? await providerFetch(url, { ...init, redirect: "manual" })
				: await safeProviderFetch(providerFetch, url, init, "base URL");
			upstreamStatus = response.status;
			const text = await response.text();
			try {
				payload = text ? JSON.parse(text) : {};
			} catch {
				payload = {};
			}
		} catch {
			payload = null;
		}
		const latencyMs = Date.now() - started;
		const tokens = readTokenUsage(payload);
		const prices = await loadPrices(gateway.id);
		const estimatedCost = estimateCost(prices, model, tokens.input, tokens.output);
		const status = upstreamStatus >= 200 && upstreamStatus < 300 ? "ok" : "error";

		await AiUsageService.record({
			orgId: caller.orgId,
			gatewayId: gateway.id,
			identity,
			provider: gateway.provider,
			model,
			inputTokens: tokens.input,
			outputTokens: tokens.output,
			latencyMs,
			status,
			decisionReason: status === "ok" ? null : `upstream_${upstreamStatus}`,
			estimatedCost,
		});

		// The caller never receives the provider key, even when the upstream echoes it.
		return {
			status: upstreamStatus,
			body: responseWithoutProviderKey(payload, providerKey),
		};
	}

	private static async hostAllowlisted(orgId: string, hostname: string): Promise<boolean> {
		const hosts = await AiGatewayService.listAllowlistHosts(orgId);
		return hosts.includes(hostname.trim().toLowerCase().replace(/^\[|\]$/g, ""));
	}
}
