import type { Context } from "hono";
import { decodeJwt } from "jose";

import { confirmationThumbprint, readUnverifiedClientId } from "@/helpers/dpop";
import { ForbiddenError, ValidationError } from "@/libs/errors";
import { tokenVaultScopeDenied } from "@/services/mcp/oauth-discovery";
import { isJsonRpcNotification } from "@/services/mcp/streamable-http";
import { handleTokenVaultMcp } from "@/services/token-vault.mcp";
import { TokenVaultService, type TokenVaultCaller } from "@/services/token-vault.service";

function textVar(value: unknown) {
	return typeof value === "string" ? value : "";
}

function callerFrom(c: Context): TokenVaultCaller {
	const authorization = c.req.header("Authorization") ?? "";
	const clientId = readUnverifiedClientId(authorization);
	let deviceJkt = textVar(c.get("dpop_jkt"));
	if (!deviceJkt && clientId) {
		try {
			deviceJkt = confirmationThumbprint(
				decodeJwt(authorization.replace(/^(?:Bearer|DPoP)\s+/i, "")) as Record<string, unknown>,
			);
		} catch {
			deviceJkt = "";
		}
	}
	const grant = scopeGrantFrom(authorization);
	return {
		userId: textVar(c.get("user_id")),
		orgId: textVar(c.get("org_id")),
		authType: textVar(c.get("auth_type")),
		directoryUserId: textVar(c.get("directory_user_id")),
		clientId,
		deviceJkt,
		scopes: grant.scopes,
		consentSelected: grant.consentSelected,
	};
}

function scopeGrantFrom(authorization: string): { scopes: string[] | null; consentSelected: boolean } {
	const token = authorization.replace(/^(?:Bearer|DPoP)\s+/i, "").trim();
	const parts = token.split(".");
	if (parts.length !== 3) return { scopes: null, consentSelected: false };
	try {
		const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
		let scopes: string[] | null = null;
		if (typeof payload.scope === "string") {
			scopes = payload.scope.length === 0 ? [] : payload.scope.split(/\s+/).filter(Boolean);
		} else if (Array.isArray(payload.scope)) {
			scopes = payload.scope.filter((item): item is string => typeof item === "string");
		}
		return { scopes, consentSelected: payload.scope_consent === "selected" };
	} catch {
		return { scopes: null, consentSelected: false };
	}
}

function readObject(value: unknown): Record<string, unknown> | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	return value as Record<string, unknown>;
}

export class TokenVaultController {
	public static readonly getSettings = async (c: Context) => {
		const caller = callerFrom(c);
		await TokenVaultService.assertPrincipal(caller);
		return c.json(await TokenVaultService.readFlags(caller.orgId));
	};

	public static readonly setEnabled = async (c: Context) => {
		const caller = callerFrom(c);
		const body = readObject(await c.req.json().catch(() => null));
		if (!body) throw new ValidationError("A settings object is required.", "VALIDATION_ERROR");
		if ("enabled" in body && typeof body.enabled !== "boolean") {
			throw new ValidationError("enabled must be a boolean.", "VALIDATION_ERROR");
		}
		if ("auto_approve_non_protected" in body && typeof body.auto_approve_non_protected !== "boolean") {
			throw new ValidationError("auto_approve_non_protected must be a boolean.", "VALIDATION_ERROR");
		}
		if ("protected_requires_approval" in body && body.protected_requires_approval !== true) {
			throw new ValidationError(
				"Protected environments always require human approval.",
				"TOKEN_VAULT_PROTECTED_APPROVAL_LOCKED",
			);
		}
		return c.json(
			await TokenVaultService.updateSettings(caller, {
				enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
				auto_approve_non_protected:
					typeof body.auto_approve_non_protected === "boolean" ? body.auto_approve_non_protected : undefined,
			}),
		);
	};

	public static readonly listRequests = async (c: Context) => {
		const caller = callerFrom(c);
		const items = await TokenVaultService.listRequests(caller);
		return c.json({ items });
	};

	public static readonly authorizeRequest = async (c: Context) => {
		const caller = callerFrom(c);
		const id = c.req.param("reference") ?? "";
		const body = readObject(await c.req.json().catch(() => null));
		if (body && ["value", "secret", "plaintext", "resolved"].some(key => key in body)) {
			throw new ValidationError(
				"Token vault does not accept a value from this client.",
				"TOKEN_VAULT_VALUE_REJECTED",
			);
		}
		return c.json(await TokenVaultService.authorizeRequest(caller, id));
	};

	public static readonly addAttachment = async (c: Context) => {
		const caller = callerFrom(c);
		const body = readObject(await c.req.json().catch(() => null));
		const appId = typeof body?.app_id === "string" ? body.app_id : "";
		if (!appId) throw new ValidationError("app_id is required.", "VALIDATION_ERROR");
		const created = await TokenVaultService.addAttachment(caller, {
			app_id: appId,
			env_type_id: typeof body?.env_type_id === "string" ? body.env_type_id : null,
			path_prefix: typeof body?.path_prefix === "string" ? body.path_prefix : null,
		});
		return c.json(created, 201);
	};

	public static readonly listReferences = async (c: Context) => {
		const caller = callerFrom(c);
		const items = await TokenVaultService.listReferences(caller, {
			app_id: c.req.query("app_id"),
			env_type_id: c.req.query("env_type_id"),
			session_id: c.req.query("session_id"),
		});
		return c.json({ items });
	};

	public static readonly readReference = async (c: Context) => {
		const caller = callerFrom(c);
		const id = c.req.param("reference") ?? "";
		return c.json(await TokenVaultService.readReference(caller, id));
	};

	public static readonly storeCollection = async (c: Context) => {
		const caller = callerFrom(c);
		const id = c.req.param("reference") ?? "";
		const body = readObject(await c.req.json().catch(() => null));
		if (!body || typeof body.value !== "string" || body.value.length === 0) {
			throw new ValidationError("A value is required.", "VALIDATION_ERROR");
		}
		return c.json(await TokenVaultService.storeCollection(caller, id, body.value));
	};

	public static readonly storeSession = async (c: Context) => {
		const caller = callerFrom(c);
		const body = readObject(await c.req.json().catch(() => null));
		if (!body || typeof body.value !== "string" || typeof body.name !== "string" || typeof body.session_id !== "string") {
			throw new ValidationError("Name, session id, and value are required.", "VALIDATION_ERROR");
		}
		return c.json(await TokenVaultService.storeSession(caller, {
			name: body.name,
			session_id: body.session_id,
			value: body.value,
		}), 201);
	};

	public static readonly mcp = async (c: Context) => {
		const caller = callerFrom(c);
		await TokenVaultService.assertPrincipal(caller);
		await TokenVaultService.assertEnabled(caller.orgId);
		const body = readObject(await c.req.json().catch(() => null));
		if (!body || typeof body.method !== "string") {
			throw new ValidationError("A method is required.", "VALIDATION_ERROR");
		}
		if (body.jsonrpc === "2.0" && isJsonRpcNotification(body)) {
			return c.newResponse(null, 202);
		}
		try {
			const result = await handleTokenVaultMcp(caller, body);
			return c.json(result);
		} catch (err) {
			if (err instanceof ForbiddenError && err.code === "TOKEN_VAULT_SCOPE_REQUIRED") {
				return tokenVaultScopeDenied(c, "token_vault");
			}
			throw err;
		}
	};
}
