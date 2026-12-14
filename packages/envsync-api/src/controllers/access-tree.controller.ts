import type { Context } from "hono";
import { getCookie } from "hono/cookie";

import { confirmationThumbprint, readUnverifiedClientId } from "@/helpers/dpop";
import { ForbiddenError, ValidationError } from "@/libs/errors";
import {
	StepUpRequiredError,
	stepUpAuthorizeUrl,
	AccessTreeService,
} from "@/services/access-tree.service";
import type { TokenVaultCaller } from "@/services/token-vault.service";

function text(value: unknown) {
	return typeof value === "string" ? value : "";
}

/** Bearer, DPoP, and cookie sessions all present a credential. */
function presentedToken(c: Context) {
	const header = (c.req.header("Authorization") ?? "").replace(/^(?:Bearer|DPoP)\s+/i, "").trim();
	if (header) return header;
	return getCookie(c, "access_token") ?? "";
}

function tokenPayload(c: Context): Record<string, unknown> | null {
	const parts = presentedToken(c).split(".");
	if (parts.length !== 3) return null;
	try {
		return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
	} catch {
		return null;
	}
}

/**
 * The scope claim must be a string that includes token_vault. A missing claim,
 * an opaque credential, and a non-string claim all read as "no scope" and deny.
 */
function scopeGrantOf(payload: Record<string, unknown> | null): string[] | null {
	if (!payload || typeof payload.scope !== "string") return null;
	return payload.scope.split(/\s+/).filter(Boolean);
}

function assertVaultScope(c: Context) {
	const scopes = scopeGrantOf(tokenPayload(c));
	if (!scopes || !scopes.includes("token_vault")) {
		throw new ForbiddenError("This call requires the token_vault scope.", "TOKEN_VAULT_SCOPE_REQUIRED");
	}
}

function callerFrom(c: Context): TokenVaultCaller {
	const token = presentedToken(c);
	const payload = tokenPayload(c);
	const clientId = readUnverifiedClientId(token);
	let deviceJkt = text(c.get("dpop_jkt"));
	if (!deviceJkt && payload) deviceJkt = confirmationThumbprint(payload);
	let elevatedUntil: Date | null = null;
	if (payload && typeof payload.elevated_until === "number") {
		elevatedUntil = new Date(payload.elevated_until * 1000);
	}
	return {
		userId: text(c.get("user_id")),
		orgId: text(c.get("org_id")),
		authType: text(c.get("auth_type")),
		directoryUserId: text(c.get("directory_user_id")),
		clientId,
		deviceJkt,
		scopes: scopeGrantOf(payload),
		elevatedUntil,
	};
}

async function bodyOf(c: Context) {
	const body = await c.req.json().catch(() => null);
	if (!body || typeof body !== "object" || Array.isArray(body)) return {};
	return body as Record<string, unknown>;
}

function queryRecord(value: unknown): Record<string, string> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	const out: Record<string, string> = {};
	for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
		if (typeof item === "string") out[key] = item;
	}
	return out;
}

export class AccessTreeController {
	public static readonly list = async (c: Context) => {
		assertVaultScope(c);
		const trees = await AccessTreeService.list(callerFrom(c), c.req.query("q"));
		return c.json({ access_trees: trees });
	};

	public static readonly get = async (c: Context) => {
		assertVaultScope(c);
		return c.json(await AccessTreeService.get(callerFrom(c), c.req.param("name")));
	};

	public static readonly create = async (c: Context) => {
		assertVaultScope(c);
		const created = await AccessTreeService.create(callerFrom(c), await bodyOf(c));
		return c.json(created, 201);
	};

	public static readonly addIntegration = async (c: Context) => {
		assertVaultScope(c);
		const created = await AccessTreeService.addIntegration(callerFrom(c), c.req.param("name"), await bodyOf(c));
		return c.json(created, 201);
	};

	public static readonly inject = async (c: Context) => {
		assertVaultScope(c);
		const body = await bodyOf(c);
		const host = text(body.host);
		if (!host) throw new ValidationError("host is required.", "ACCESS_INJECT_INVALID");
		try {
			const result = await AccessTreeService.inject(callerFrom(c), c.req.param("name"), {
				host,
				path: text(body.path) || "/",
				query: queryRecord(body.query),
			});
			return c.json(result);
		} catch (error) {
			return stepUpOrThrow(c, error);
		}
	};

	public static readonly env = async (c: Context) => {
		assertVaultScope(c);
		try {
			return c.json(await AccessTreeService.env(callerFrom(c), c.req.param("name")));
		} catch (error) {
			return stepUpOrThrow(c, error);
		}
	};

	public static readonly oauthStart = async (c: Context) => {
		assertVaultScope(c);
		try {
			const started = await AccessTreeService.oauthStart(
				callerFrom(c),
				c.req.param("name"),
				c.req.param("integration"),
			);
			return c.json(started);
		} catch (error) {
			return stepUpOrThrow(c, error);
		}
	};

	public static readonly oauthCallback = async (c: Context) => {
		assertVaultScope(c);
		const body = await bodyOf(c);
		try {
			const done = await AccessTreeService.oauthCallback(
				callerFrom(c),
				c.req.param("name"),
				c.req.param("integration"),
				{ code: text(body.code), redirect_uri: text(body.redirect_uri), state: text(body.state) },
			);
			return c.json(done);
		} catch (error) {
			return stepUpOrThrow(c, error);
		}
	};
}

function stepUpOrThrow(c: Context, error: unknown): Response {
	if (error instanceof StepUpRequiredError) {
		return c.json(
			{
				error: error.message,
				code: "STEP_UP_REQUIRED",
				authorize_url: stepUpAuthorizeUrl(),
				status: "pending_auth",
				integration_id: error.integrationId,
				state: error.state,
			},
			403,
		);
	}
	if (error instanceof ForbiddenError && error.code === "STEP_UP_REQUIRED") {
		return c.json(
			{ error: error.message, code: "STEP_UP_REQUIRED", authorize_url: stepUpAuthorizeUrl() },
			403,
		);
	}
	throw error;
}
