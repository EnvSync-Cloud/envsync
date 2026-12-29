import { AsyncLocalStorage } from "node:async_hooks";
import { trace, type Attributes } from "@opentelemetry/api";

/**
 * Span attribute names for executor (actor) and executee (tenant) attribution.
 * IDs and actor types only — never tokens, secrets, emails, or other PII.
 */
export const TRACE_ATTR = {
	ENDUSER_ID: "enduser.id",
	USER_ID: "envsync.user_id",
	ACTOR_TYPE: "envsync.actor_type",
	API_KEY_ID: "envsync.api_key_id",
	AGENT_ID: "envsync.agent_id",
	ORG_ID: "envsync.org_id",
	ACTOR_ORG_ID: "envsync.actor_org_id",
	TARGET_ORG_ID: "envsync.target_org_id",
	AUTH_TYPE: "envsync.auth_type",
} as const;

export type TraceActorType = "user" | "api_key" | "agent" | "service";

export type TraceAttributionInput = {
	actorType: TraceActorType;
	/** EnvSync users.id when a membership/user row is known. */
	userId?: string | null;
	/** Stable actor identifier (IdP subject, user id, or agent id). */
	enduserId?: string | null;
	/** Executee tenant org id. */
	orgId?: string | null;
	/** Caller org when it differs from the executee tenant. */
	actorOrgId?: string | null;
	/** Executee tenant when it differs from the caller org. */
	targetOrgId?: string | null;
	apiKeyId?: string | null;
	agentId?: string | null;
	/** Credential class from validateAccess (JWT, API_KEY, …), not PII. */
	authType?: string | null;
};

type AttributionStore = {
	attributes: Attributes;
};

const requestAttribution = new AsyncLocalStorage<AttributionStore>();

function idValue(value: string | null | undefined): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed ? trimmed : undefined;
}

/**
 * Build OTel attributes from actor/org context. Omits empty values so
 * unauthenticated requests do not get blank user or org fields.
 */
export function toSpanAttributes(input: TraceAttributionInput): Attributes {
	const attrs: Attributes = {
		[TRACE_ATTR.ACTOR_TYPE]: input.actorType,
	};

	const userId = idValue(input.userId);
	const enduserId = idValue(input.enduserId) ?? userId;
	const apiKeyId = idValue(input.apiKeyId);
	const agentId = idValue(input.agentId);
	const authType = idValue(input.authType);
	const actorOrgId = idValue(input.actorOrgId);
	const targetOrgId = idValue(input.targetOrgId);
	const orgId = idValue(input.orgId) ?? targetOrgId ?? actorOrgId;

	if (enduserId) attrs[TRACE_ATTR.ENDUSER_ID] = enduserId;
	if (userId) attrs[TRACE_ATTR.USER_ID] = userId;
	if (apiKeyId) attrs[TRACE_ATTR.API_KEY_ID] = apiKeyId;
	if (agentId) attrs[TRACE_ATTR.AGENT_ID] = agentId;
	if (authType) attrs[TRACE_ATTR.AUTH_TYPE] = authType;
	if (orgId) attrs[TRACE_ATTR.ORG_ID] = orgId;
	if (actorOrgId && targetOrgId && actorOrgId !== targetOrgId) {
		attrs[TRACE_ATTR.ACTOR_ORG_ID] = actorOrgId;
		attrs[TRACE_ATTR.TARGET_ORG_ID] = targetOrgId;
	}

	return attrs;
}

/** Run `fn` with a request-scoped attribution bag child spans and logs can read. */
export function runWithTraceAttributionStore<T>(fn: () => T): T {
	return requestAttribution.run({ attributes: {} }, fn);
}

export function currentAttributionAttributes(): Attributes {
	const store = requestAttribution.getStore();
	if (!store) return {};
	return { ...store.attributes };
}

export function spanAttributesWithAttribution(extra: Attributes = {}): Attributes {
	return { ...currentAttributionAttributes(), ...extra };
}

/**
 * Stamp actor/org IDs on the active span and the request attribution store.
 * Safe with no active span (no-op besides the store). Call again when org or
 * actor context is enriched later in the request.
 */
export function applyTraceAttribution(input: TraceAttributionInput): void {
	const attrs = toSpanAttributes(input);
	const store = requestAttribution.getStore();
	if (store) {
		Object.assign(store.attributes, attrs);
	}
	const span = trace.getActiveSpan();
	if (span) {
		span.setAttributes(attrs);
	}
}
