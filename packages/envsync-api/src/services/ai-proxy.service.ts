import { DB } from "@/libs/db";
import { ForbiddenError, NotFoundError, ValidationError } from "@/libs/errors";
import {
	assertGatewayBaseUrlAllowed,
	AiGatewayService,
	callerCanUseAiGateway,
	type AiGatewayCaller,
} from "@/services/ai-gateway.service";
import {
	AiPolicyService,
	groupUsageFilter,
	mergeGuardrails,
	type AiPolicyPublic,
	type EffectiveGuardrails,
} from "@/services/ai-policy.service";
import { AiUsageService, estimateCost, type AiUsageIdentity } from "@/services/ai-usage.service";
import {
	extractPromptText,
	extractResponseSummary,
	redactChatBody,
} from "@/services/pii-redactor";
import { RoleService } from "@/services/role.service";
import { pinnedProviderFetch, safeProviderFetch, type ProviderFetchInit } from "@/helpers/provider-url";
import { stepUpAuthorizeUrl } from "@/services/access-tree.service";

/**
 * Gateway call path (Cut 14 Dec, Item 3): POST /api/ai/v1/chat/completions.
 *
 * EnvSync attaches the sealed provider key and forwards the request to the
 * gateway's upstream. The caller never receives the key. Policy checks —
 * project scope, auth group, step-up, allowed model, safe base URL, then
 * matching `ai_gateway_policy` rows — run before any outbound request, and
 * every call (allowed or denied) writes one metadata-only usage row.
 *
 * Prompt text is stored only when a matching policy enables prompt capture,
 * always after PII redaction, on `ai_gateway_prompt_capture`.
 *
 * Cut 4: `stream: true` forwards upstream SSE. An upstream body over 1 MiB
 * is dropped, an upstream 3xx fails closed (never followed), and a missing
 * price or a reached daily spend cap denies before any outbound request.
 */

export type AiChatCaller = AiGatewayCaller & {
	identity: AiUsageIdentity;
	roleName: string;
};

export type AiChatResult = {
	status: number;
	body: Record<string, unknown>;
};

export type AiChatStream = {
	kind: "stream";
	status: number;
	stream: ReadableStream<Uint8Array>;
	headers: Record<string, string>;
};

export type AiChatOutcome = (AiChatResult & { kind?: "json" }) | AiChatStream;

export function isAiChatStream(result: AiChatOutcome): result is AiChatStream {
	return result.kind === "stream";
}

type ProviderFetch = (url: string, init: ProviderFetchInit) => Promise<Response>;

let providerFetch: ProviderFetch = (url, init) => fetch(url, init);

export function setAiProviderFetchForTests(next: ProviderFetch | null) {
	providerFetch = next ?? ((url, init) => fetch(url, init));
}

const CHAT_TAIL = "/chat/completions";

/** Upstream bodies over 1 MiB are dropped and replaced with an empty body. */
const MAX_UPSTREAM_BODY_BYTES = 1024 * 1024;

/**
 * Read an upstream body with a hard cap. Returns null when the body is larger
 * than `cap` (the caller replaces it with an empty body), so a huge upstream
 * body is never buffered whole.
 */
async function readBodyCapped(
	response: Response,
	cap = MAX_UPSTREAM_BODY_BYTES,
): Promise<string | null> {
	const declared = Number(response.headers.get("content-length") ?? "");
	if (Number.isFinite(declared) && declared > cap) {
		await response.body?.cancel().catch(() => undefined);
		return null;
	}
	const stream = response.body;
	if (!stream) return "";
	const reader = stream.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value) continue;
			total += value.byteLength;
			if (total > cap) {
				await reader.cancel().catch(() => undefined);
				return null;
			}
			chunks.push(value);
		}
	} finally {
		try {
			reader.releaseLock();
		} catch {
			// cancel() may already have released the reader.
		}
	}
	const merged = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return new TextDecoder().decode(merged);
}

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
	status = 403,
): { reason: string; result: AiChatResult } {
	return {
		reason,
		result: {
			status,
			body: { error, code, ...extra },
		},
	};
}

async function policyLimitDenial(
	matching: AiPolicyPublic[],
	orgId: string,
	gatewayId: string,
	identityId: string,
): Promise<{ reason: string; result: AiChatResult } | null> {
	for (const policy of matching) {
		const groupFilter = groupUsageFilter(policy);
		if (policy.group_budget_limit != null) {
			const spent = await AiPolicyService.windowSpend(
				orgId,
				gatewayId,
				policy.budget_reset_days,
				groupFilter,
			);
			if (spent >= Number(policy.group_budget_limit)) {
				return deny(
					"budget_limit_exceeded",
					"The group budget limit has been reached.",
					"budget_limit_exceeded",
					{},
					429,
				);
			}
		}
		if (policy.individual_budget_limit != null) {
			const spent = await AiPolicyService.windowSpend(
				orgId,
				gatewayId,
				policy.budget_reset_days,
				{ identityId },
			);
			if (spent >= Number(policy.individual_budget_limit)) {
				return deny(
					"budget_limit_exceeded",
					"The individual budget limit has been reached.",
					"budget_limit_exceeded",
					{},
					429,
				);
			}
		}
		if (policy.group_token_limit != null) {
			const tokens = await AiPolicyService.windowTokens(
				orgId,
				gatewayId,
				policy.token_reset_days,
				groupFilter,
			);
			if (tokens >= policy.group_token_limit) {
				return deny(
					"token_limit_exceeded",
					"The group token limit has been reached.",
					"token_limit_exceeded",
					{},
					429,
				);
			}
		}
		if (policy.individual_token_limit != null) {
			const tokens = await AiPolicyService.windowTokens(
				orgId,
				gatewayId,
				policy.token_reset_days,
				{ identityId },
			);
			if (tokens >= policy.individual_token_limit) {
				return deny(
					"token_limit_exceeded",
					"The individual token limit has been reached.",
					"token_limit_exceeded",
					{},
					429,
				);
			}
		}
	}
	return null;
}

async function maybeCapture(input: {
	guardrails: EffectiveGuardrails;
	orgId: string;
	gatewayId: string;
	usageId: string | null;
	identityId: string | null;
	model: string;
	promptText: string;
	responseSummary: string | null;
}): Promise<void> {
	if (!input.guardrails.captureEnabled) return;
	await AiPolicyService.capturePrompt({
		orgId: input.orgId,
		gatewayId: input.gatewayId,
		policyId: input.guardrails.capturePolicyId,
		usageId: input.usageId,
		identityId: input.identityId,
		model: input.model,
		promptText: input.promptText,
		responseSummary: input.responseSummary,
		retentionDays: input.guardrails.captureRetentionDays,
	});
}

export class AiProxyService {
	/**
	 * Resolve the gateway for a call: explicit id or name (x-envsync-gateway
	 * header or body.gateway) wins, else the sole gateway, else the org default.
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
		const fallback = rows.find(row => row.is_default === true);
		if (fallback) return fallback;
		throw new ValidationError(
			"x-envsync-gateway must name a gateway, or set an organization default gateway.",
			"gateway_required",
		);
	}

	public static async chatCompletions(
		caller: AiChatCaller,
		ref: string | null,
		body: Record<string, unknown>,
	): Promise<AiChatOutcome> {
		const model = typeof body.model === "string" ? body.model.trim() : "";
		const identity = caller.identity;
		const wantsStream = Boolean(body.stream);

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
		} catch (error) {
			if (error instanceof ValidationError) {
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
					decisionReason: "gateway_required",
					estimatedCost: "0.000000",
				});
				return {
					status: 422,
					body: {
						error: error.message,
						code: error.code || "gateway_required",
					},
				};
			}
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
		// The match ignores case (Cut 15 Dec, Item 6).
		if (gateway.auth_group) {
			const manages = await RoleService.checkPermission(caller.roleId, "manage_ai_gateway").catch(
				() => false,
			);
			const role = caller.roleName.trim().toLowerCase();
			const group = gateway.auth_group.trim().toLowerCase();
			if (!manages && role !== group) {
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

		const matching = await AiPolicyService.matchingForCall(caller.orgId, gateway.id, caller);
		const guardrails = mergeGuardrails(matching);
		if (guardrails.allowedModels && !guardrails.allowedModels.includes(model)) {
			return denied(deny("model_not_allowed", "The requested model is not allowed.", "model_not_allowed"));
		}

		const overLimit = await policyLimitDenial(matching, caller.orgId, gateway.id, identity.id);
		if (overLimit) return denied(overLimit);

		let outbound = body;
		if (guardrails.piiEnabled) {
			const redacted = redactChatBody(body);
			if (redacted.detected && guardrails.piiMode === "block") {
				const blocked = await denied(
					deny("pii_detected", "The request contains PII and was blocked.", "pii_detected", {}, 400),
				);
				await maybeCapture({
					guardrails,
					orgId: caller.orgId,
					gatewayId: gateway.id,
					usageId: null,
					identityId: identity.id,
					model,
					promptText: extractPromptText(redacted.body),
					responseSummary: null,
				});
				return blocked;
			}
			outbound = redacted.body;
		}
		const promptText = extractPromptText(outbound);

		// Price policy (Cut 15 Dec, Item 6): no price row means no call, so
		// every call can be priced and counted against the spend ceiling.
		const prices = await loadPrices(gateway.id);
		if (!prices.some(price => price.model === model)) {
			return denied(deny("price_missing", "No price is configured for this model.", "model_price_missing"));
		}

		// Hard spend ceiling (Cut 15 Dec, Item 6): per gateway per UTC day, the
		// sum of estimated_cost. A null cap denies; crossing the cap denies.
		// Both fail before any outbound request.
		const capRaw = gateway.daily_spend_cap;
		if (capRaw === null || capRaw === undefined) {
			return denied(
				deny("spend_cap_missing", "This gateway has no daily spend cap.", "daily_spend_cap_required"),
			);
		}
		const spentToday = await AiUsageService.dailySpend(gateway.id, new Date());
		if (Number(spentToday) >= Number(capRaw)) {
			return denied(
				deny("spend_cap_exceeded", "The daily spend cap has been reached.", "daily_spend_cap_exceeded"),
			);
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

		const outboundPayload: Record<string, unknown> = { ...outbound };
		delete outboundPayload.gateway;
		if (wantsStream) {
			outboundPayload.stream = true;
			outboundPayload.stream_options = { include_usage: true };
			return this.forwardUpstreamStream({
				caller,
				gateway,
				identity,
				model,
				prices,
				capRaw: String(capRaw),
				target,
				providerKey,
				outbound: outboundPayload,
				guardrails,
				promptText,
			});
		}

		const started = Date.now();
		let upstreamStatus = 502;
		let payload: unknown = null;
		let redirectBlocked = false;
		let bodyDropped = false;
		try {
			const url = completionsUrl(target.toString());
			const init: RequestInit = {
				method: "POST",
				headers: {
					"content-type": "application/json",
					authorization: `Bearer ${providerKey}`,
				},
				body: JSON.stringify(outboundPayload),
				redirect: "manual",
			};
			const allowlisted = await AiProxyService.hostAllowlisted(caller.orgId, target.hostname);
			// Both paths connect to the address that was checked and send one
			// request. A 3xx is never followed.
			const response = allowlisted
				? await pinnedProviderFetch(providerFetch, url, init, "base URL")
				: await safeProviderFetch(providerFetch, url, init, "base URL");
			upstreamStatus = response.status;
			if (upstreamStatus >= 300 && upstreamStatus < 400) {
				// Fail closed (Cut 15 Dec, Item 6): no redirect is followed.
				redirectBlocked = true;
				payload = {};
				await response.body?.cancel().catch(() => undefined);
			} else {
				const text = await readBodyCapped(response);
				if (text === null) {
					// Over the cap: the body is dropped and replaced with an empty body.
					payload = {};
					bodyDropped = true;
				} else {
					try {
						payload = text ? JSON.parse(text) : {};
					} catch {
						payload = {};
					}
				}
			}
		} catch (error) {
			// safeProviderFetch only raises ACCESS_OAUTH_FAILED after a 3xx: the
			// same fail-closed answer as the allowlisted path, no second request.
			redirectBlocked =
				error instanceof ValidationError && error.code === "ACCESS_OAUTH_FAILED";
			payload = redirectBlocked ? {} : null;
		}
		const latencyMs = Date.now() - started;

		if (redirectBlocked) {
			await AiUsageService.record({
				orgId: caller.orgId,
				gatewayId: gateway.id,
				identity,
				provider: gateway.provider,
				model,
				inputTokens: 0,
				outputTokens: 0,
				latencyMs,
				status: "denied",
				decisionReason: "redirect_blocked",
				estimatedCost: "0.000000",
			});
			return {
				status: 403,
				body: {
					error: "The upstream attempted a redirect.",
					code: "ai_gateway_redirect_blocked",
				},
			};
		}

		const tokens = readTokenUsage(payload);
		let estimatedCost = estimateCost(prices, model, tokens.input, tokens.output);
		let status: "ok" | "error" = upstreamStatus >= 200 && upstreamStatus < 300 ? "ok" : "error";
		let decisionReason: string | null = status === "ok" ? null : `upstream_${upstreamStatus}`;
		if (bodyDropped) {
			// Usage is inside the body we dropped. A zero cost would let
			// oversized replies bypass the daily ceiling, so charge the cap.
			// An unreadable cap charges the numeric(18, 6) maximum instead.
			const capNumber = Number(capRaw);
			estimatedCost =
				Number.isFinite(capNumber) && capNumber > 0 ? capNumber.toFixed(6) : "999999999999.000000";
			status = "error";
			decisionReason = "upstream_body_dropped";
		}

		const usageId = await AiUsageService.record({
			orgId: caller.orgId,
			gatewayId: gateway.id,
			identity,
			provider: gateway.provider,
			model,
			inputTokens: tokens.input,
			outputTokens: tokens.output,
			latencyMs,
			status,
			decisionReason,
			estimatedCost,
		});

		if (status === "ok") {
			const responseBody = responseWithoutProviderKey(payload, providerKey);
			const responseSummary = extractResponseSummary(responseBody);
			await maybeCapture({
				guardrails,
				orgId: caller.orgId,
				gatewayId: gateway.id,
				usageId,
				identityId: identity.id,
				model,
				promptText,
				responseSummary,
			});
			return { status: upstreamStatus, body: responseBody };
		}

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

	/**
	 * Forward upstream SSE. Policy denials stay JSON. A 3xx is never followed.
	 * Frames that still contain the provider key after redaction are dropped.
	 */
	private static async forwardUpstreamStream(input: {
		caller: AiChatCaller;
		gateway: Awaited<ReturnType<typeof AiProxyService.resolveGateway>>;
		identity: AiUsageIdentity;
		model: string;
		prices: Awaited<ReturnType<typeof loadPrices>>;
		capRaw: string;
		target: URL;
		providerKey: string;
		outbound: Record<string, unknown>;
		guardrails: EffectiveGuardrails;
		promptText: string;
	}): Promise<AiChatOutcome> {
		const started = Date.now();
		const url = completionsUrl(input.target.toString());
		const init: RequestInit = {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "text/event-stream",
				authorization: `Bearer ${input.providerKey}`,
			},
			body: JSON.stringify(input.outbound),
			redirect: "manual",
		};

		let response: Response;
		try {
			const allowlisted = await this.hostAllowlisted(input.caller.orgId, input.target.hostname);
			response = allowlisted
				? await pinnedProviderFetch(providerFetch, url, init, "base URL")
				: await safeProviderFetch(providerFetch, url, init, "base URL");
		} catch (error) {
			const redirectBlocked = error instanceof ValidationError && error.code === "ACCESS_OAUTH_FAILED";
			await AiUsageService.record({
				orgId: input.caller.orgId,
				gatewayId: input.gateway.id,
				identity: input.identity,
				provider: input.gateway.provider,
				model: input.model,
				inputTokens: 0,
				outputTokens: 0,
				latencyMs: Date.now() - started,
				status: "denied",
				decisionReason: redirectBlocked ? "redirect_blocked" : "upstream_error",
				estimatedCost: "0.000000",
			});
			if (redirectBlocked) {
				return {
					status: 403,
					body: {
						error: "The upstream attempted a redirect.",
						code: "ai_gateway_redirect_blocked",
					},
				};
			}
			return {
				status: 502,
				body: { error: "The upstream request failed.", code: "ai_gateway_upstream_error" },
			};
		}

		if (response.status >= 300 && response.status < 400) {
			await response.body?.cancel().catch(() => undefined);
			await AiUsageService.record({
				orgId: input.caller.orgId,
				gatewayId: input.gateway.id,
				identity: input.identity,
				provider: input.gateway.provider,
				model: input.model,
				inputTokens: 0,
				outputTokens: 0,
				latencyMs: Date.now() - started,
				status: "denied",
				decisionReason: "redirect_blocked",
				estimatedCost: "0.000000",
			});
			return {
				status: 403,
				body: {
					error: "The upstream attempted a redirect.",
					code: "ai_gateway_redirect_blocked",
				},
			};
		}

		const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
		const looksSse = contentType.includes("text/event-stream")
			|| (response.ok && contentType.includes("text/plain"));
		if (!looksSse) {
			const text = await readBodyCapped(response);
			let payload: unknown = {};
			let bodyDropped = false;
			if (text === null) {
				payload = {};
				bodyDropped = true;
			} else {
				try {
					payload = text ? JSON.parse(text) : {};
				} catch {
					payload = {};
				}
			}
			return this.finishJsonUpstream({
				caller: input.caller,
				gateway: input.gateway,
				identity: input.identity,
				model: input.model,
				prices: input.prices,
				capRaw: input.capRaw,
				providerKey: input.providerKey,
				guardrails: input.guardrails,
				promptText: input.promptText,
				upstreamStatus: response.status,
				payload,
				bodyDropped,
				latencyMs: Date.now() - started,
			});
		}

		const upstream = response.body;
		if (!upstream) {
			await AiUsageService.record({
				orgId: input.caller.orgId,
				gatewayId: input.gateway.id,
				identity: input.identity,
				provider: input.gateway.provider,
				model: input.model,
				inputTokens: 0,
				outputTokens: 0,
				latencyMs: Date.now() - started,
				status: "error",
				decisionReason: `upstream_${response.status}`,
				estimatedCost: "0.000000",
			});
			return {
				status: 502,
				body: { error: "The upstream request failed.", code: "ai_gateway_upstream_error" },
			};
		}

		const encoder = new TextEncoder();
		const decoder = new TextDecoder();
		const needle = input.providerKey.trim();
		let totalBytes = 0;
		let buffer = "";
		let assembled = "";
		let tokens = { input: 0, output: 0 };
		let sawUsage = false;
		let dropped = false;
		let recorded = false;

		const record = async () => {
			if (recorded) return;
			recorded = true;
			let estimatedCost = estimateCost(input.prices, input.model, tokens.input, tokens.output);
			let status: "ok" | "error" = dropped ? "error" : "ok";
			let decisionReason: string | null = dropped ? "upstream_body_dropped" : null;
			if (dropped) {
				const capNumber = Number(input.capRaw);
				estimatedCost =
					Number.isFinite(capNumber) && capNumber > 0 ? capNumber.toFixed(6) : "999999999999.000000";
			} else if (!sawUsage && assembled.length > 0) {
				const capNumber = Number(input.capRaw);
				estimatedCost =
					Number.isFinite(capNumber) && capNumber > 0 ? capNumber.toFixed(6) : estimatedCost;
				decisionReason = "usage_missing";
			}
			const usageId = await AiUsageService.record({
				orgId: input.caller.orgId,
				gatewayId: input.gateway.id,
				identity: input.identity,
				provider: input.gateway.provider,
				model: input.model,
				inputTokens: tokens.input,
				outputTokens: tokens.output,
				latencyMs: Date.now() - started,
				status,
				decisionReason,
				estimatedCost,
			});
			if (status === "ok") {
				await maybeCapture({
					guardrails: input.guardrails,
					orgId: input.caller.orgId,
					gatewayId: input.gateway.id,
					usageId,
					identityId: input.identity.id,
					model: input.model,
					promptText: input.promptText,
					responseSummary: assembled ? assembled.slice(0, 2000) : null,
				});
			}
		};

		const stream = new ReadableStream<Uint8Array>({
			async start(controller) {
				const reader = upstream.getReader();
				const enqueueFrame = (frame: string) => {
					const sanitized = sanitizeSseFrame(frame, needle);
					if (sanitized === null) return;
					controller.enqueue(encoder.encode(sanitized));
				};
				try {
					for (;;) {
						const { done, value } = await reader.read();
						if (done) break;
						if (!value) continue;
						totalBytes += value.byteLength;
						if (totalBytes > MAX_UPSTREAM_BODY_BYTES) {
							dropped = true;
							await reader.cancel().catch(() => undefined);
							break;
						}
						buffer += decoder.decode(value, { stream: true });
						const split = takeSseFrames(buffer);
						buffer = split.rest;
						for (const frame of split.frames) {
							const parsed = parseSsePayload(frame);
							if (parsed.usage) {
								tokens = parsed.usage;
								sawUsage = true;
							}
							if (parsed.content) assembled += parsed.content;
							enqueueFrame(frame);
						}
					}
					buffer += decoder.decode();
					if (buffer.trim()) {
						const parsed = parseSsePayload(buffer.endsWith("\n\n") ? buffer : `${buffer}\n\n`);
						if (parsed.usage) {
							tokens = parsed.usage;
							sawUsage = true;
						}
						if (parsed.content) assembled += parsed.content;
						enqueueFrame(buffer.endsWith("\n\n") ? buffer : `${buffer}\n\n`);
					}
				} catch {
					dropped = dropped || assembled.length === 0;
				} finally {
					try {
						reader.releaseLock();
					} catch {
						// Already released.
					}
					try {
						await record();
					} catch {
						// Usage write failure must not leak the provider key.
					}
					try {
						controller.close();
					} catch {
						// Consumer already closed.
					}
				}
			},
			cancel() {
				void upstream.cancel().catch(() => undefined);
				void record();
			},
		});

		return {
			kind: "stream",
			status: 200,
			stream,
			headers: {
				"content-type": "text/event-stream; charset=utf-8",
				"cache-control": "no-cache, no-transform",
				"x-accel-buffering": "no",
			},
		};
	}

	private static async finishJsonUpstream(input: {
		caller: AiChatCaller;
		gateway: Awaited<ReturnType<typeof AiProxyService.resolveGateway>>;
		identity: AiUsageIdentity;
		model: string;
		prices: Awaited<ReturnType<typeof loadPrices>>;
		capRaw: string;
		providerKey: string;
		guardrails: EffectiveGuardrails;
		promptText: string;
		upstreamStatus: number;
		payload: unknown;
		bodyDropped: boolean;
		latencyMs: number;
	}): Promise<AiChatResult> {
		const tokens = readTokenUsage(input.payload);
		let estimatedCost = estimateCost(input.prices, input.model, tokens.input, tokens.output);
		let status: "ok" | "error" = input.upstreamStatus >= 200 && input.upstreamStatus < 300 ? "ok" : "error";
		let decisionReason: string | null = status === "ok" ? null : `upstream_${input.upstreamStatus}`;
		if (input.bodyDropped) {
			const capNumber = Number(input.capRaw);
			estimatedCost =
				Number.isFinite(capNumber) && capNumber > 0 ? capNumber.toFixed(6) : "999999999999.000000";
			status = "error";
			decisionReason = "upstream_body_dropped";
		}
		const usageId = await AiUsageService.record({
			orgId: input.caller.orgId,
			gatewayId: input.gateway.id,
			identity: input.identity,
			provider: input.gateway.provider,
			model: input.model,
			inputTokens: tokens.input,
			outputTokens: tokens.output,
			latencyMs: input.latencyMs,
			status,
			decisionReason,
			estimatedCost,
		});
		const responseBody = responseWithoutProviderKey(input.payload, input.providerKey);
		if (status === "ok") {
			await maybeCapture({
				guardrails: input.guardrails,
				orgId: input.caller.orgId,
				gatewayId: input.gateway.id,
				usageId,
				identityId: input.identity.id,
				model: input.model,
				promptText: input.promptText,
				responseSummary: extractResponseSummary(responseBody),
			});
		}
		return { status: input.upstreamStatus, body: responseBody };
	}
}

function takeSseFrames(buffer: string): { frames: string[]; rest: string } {
	const normalized = buffer.replace(/\r\n/g, "\n");
	const frames: string[] = [];
	let rest = normalized;
	let mark = rest.indexOf("\n\n");
	while (mark !== -1) {
		frames.push(rest.slice(0, mark + 2));
		rest = rest.slice(mark + 2);
		mark = rest.indexOf("\n\n");
	}
	return { frames, rest };
}

function sanitizeSseFrame(frame: string, needle: string): string | null {
	if (!needle) return frame;
	if (!frame.includes(needle)) return frame;
	const redacted = frame.split(needle).join("[redacted]");
	if (redacted.includes(needle)) return null;
	return redacted;
}

function parseSsePayload(frame: string): { usage: { input: number; output: number } | null; content: string } {
	const data: string[] = [];
	for (const line of frame.split("\n")) {
		const trimmed = line.trim();
		if (trimmed.startsWith("data:")) data.push(trimmed.slice("data:".length).trim());
	}
	const payload = data.join("\n");
	if (!payload || payload === "[DONE]") return { usage: null, content: "" };
	try {
		const json: unknown = JSON.parse(payload);
		const usage = readTokenUsage(json);
		const hasUsage = usage.input > 0 || usage.output > 0
			|| Boolean((json as { usage?: unknown } | null)?.usage);
		return {
			usage: hasUsage ? usage : null,
			content: streamDeltaContent(json),
		};
	} catch {
		return { usage: null, content: "" };
	}
}

function streamDeltaContent(payload: unknown): string {
	if (!payload || typeof payload !== "object") return "";
	const choices = (payload as { choices?: unknown }).choices;
	if (!Array.isArray(choices)) return "";
	let text = "";
	for (const choice of choices) {
		if (!choice || typeof choice !== "object") continue;
		const row = choice as { delta?: { content?: unknown }; message?: { content?: unknown } };
		const content = row.delta?.content ?? row.message?.content;
		if (typeof content === "string") text += content;
	}
	return text;
}
