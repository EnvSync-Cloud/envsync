import type { Context, Next } from "hono";

import { calculateJwkThumbprint, decodeProtectedHeader, exportSPKI, importJWK, type JWK } from "jose";

import { confirmationThumbprint } from "@/helpers/dpop";
import { AppError, BusinessRuleError, ForbiddenError, NotFoundError, ValidationError } from "@/libs/errors";
import { BrokerAgentService, BrokerStepUpRequiredError } from "@/services/broker-agent.service";
import infoLogs, { LogTypes } from "@/libs/logger";
import { AccessTreeService } from "@/services/access-tree.service";

import { StepUpService } from "@/services/step-up.service";
import {
	canonicalizePath,
	MachineIdentityService,
	MACHINE_TOKEN_PREFIX,
	normalizeDeviceKey,
	type DeviceProof,
	type MachineIdentityRow,
} from "@/services/machine-identity.service";
import { MachinePolicyService, type PolicyTarget } from "@/services/machine-policy.service";
import { TokenVaultService, type TokenVaultCaller } from "@/services/token-vault.service";
import type { MachineIdentityAuditAction, MachineIdentityAuditDecision, MachineIdentityPolicyAction } from "@/types/db";

function text(value: unknown) {
	return typeof value === "string" ? value : "";
}

async function spkiFromDpopProof(proof: string, expectedJkt: string) {
	if (!proof || !expectedJkt) {
		throw new AppError("DPoP proof is required", 401, "DPOP_REQUIRED");
	}
	const header = decodeProtectedHeader(proof);
	const jwk = header.jwk;
	if (!jwk || typeof jwk !== "object") {
		throw new AppError("DPoP proof header is invalid", 401, "DPOP_INVALID");
	}
	const thumbprint = await calculateJwkThumbprint(jwk as JWK, "sha256");
	if (thumbprint !== expectedJkt) {
		throw new AppError("DPoP key does not match the token", 401, "DPOP_KEY_MISMATCH");
	}
	const key = await importJWK(jwk as JWK, "ES256");
	if (!(key instanceof CryptoKey)) {
		throw new AppError("DPoP proof header is invalid", 401, "DPOP_INVALID");
	}
	return normalizeDeviceKey(await exportSPKI(key)).spki;
}

function verifiedClaims(c: Context): Record<string, unknown> | null {
	const payload = c.get("verified_jwt");
	if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
	return payload as Record<string, unknown>;
}

/**
 * Human/admin caller from the verified JWT. Mirrors access-tree.controller:
 * a missing payload has no elevation and no scope.
 */
async function callerFrom(c: Context): Promise<TokenVaultCaller> {
	const payload = verifiedClaims(c);
	const clientId = typeof payload?.client_id === "string" ? payload.client_id : "";
	let deviceJkt = text(c.get("dpop_jkt"));
	if (!deviceJkt && payload) deviceJkt = confirmationThumbprint(payload);
	let elevatedUntil: Date | null = null;
	if (payload && typeof payload.elevated_until === "number" && Number.isFinite(payload.elevated_until)) {
		elevatedUntil = new Date(payload.elevated_until * 1000);
	}
	const userId = text(c.get("user_id"));
	const directoryUserId = text(c.get("directory_user_id"));
	const orgId = text(c.get("org_id"));
	// Atrium rc.25 does not emit elevated_until. A fresh browser step-up is stored for this session.
	// An unbound credential is not elevated; reads stay available and mutations still require step-up.
	if (!(elevatedUntil && elevatedUntil.getTime() > Date.now()) && userId && directoryUserId && orgId) {
		try {
			elevatedUntil = await StepUpService.liveElevation({
				userId,
				orgId,
				directoryUserId,
				sessionKey: deviceJkt,
			});
		} catch (error) {
			if (!(error instanceof ForbiddenError) || error.code !== "STEP_UP_REQUIRED") throw error;
			elevatedUntil = null;
		}
	}
	return {
		userId,
		orgId,
		authType: text(c.get("auth_type")),
		directoryUserId,
		clientId,
		deviceJkt,
		elevatedUntil,
	};
}

async function bodyOf(c: Context) {
	const body = await c.req.json().catch(() => null);
	if (!body || typeof body !== "object" || Array.isArray(body)) return {};
	return body as Record<string, unknown>;
}

/** Parse the raw body bytes already read for the device proof binding. */
function jsonBodyOf(raw: string): Record<string, unknown> {
	try {
		const body: unknown = JSON.parse(raw || "");
		if (!body || typeof body !== "object" || Array.isArray(body)) return {};
		return body as Record<string, unknown>;
	} catch {
		return {};
	}
}

/**
 * `from` / `to` audit bounds must be real dates: an unparseable value is a
 * 400 and is never applied as a filter. The action filter below stays a
 * bound parameter.
 */
function auditTimeBound(value: string, field: string): Date | null {
	if (!value) return null;
	const parsed = Date.parse(value);
	if (Number.isNaN(parsed)) {
		throw new BusinessRuleError(`${field} is not a valid date.`, 400, "MACHINE_AUDIT_DATE_INVALID");
	}
	return new Date(parsed);
}

/** Agent Vault admin surface: same manager-level grant the inject path requires. */
async function assertAgentVaultAdmin(caller: TokenVaultCaller) {
	const allowed = await TokenVaultService.userHasPermission(
		caller.userId,
		caller.orgId,
		"configure_token_vault",
	);
	if (!allowed) {
		throw new ForbiddenError(
			"Managing machine identities requires a manager-level role.",
			"ACCESS_MANAGER_ROLE_REQUIRED",
		);
	}
}

function stepUpDenied(message: string, authorizeUrl?: string) {
	return Response.json(
		{
			error: message,
			code: "STEP_UP_REQUIRED",
			...(authorizeUrl ? { authorize_url: authorizeUrl } : {}),
		},
		{ status: 403 },
	);
}

async function stepUpResponse(c: Context, error: unknown): Promise<Response | null> {
	if (!(error instanceof ForbiddenError) || error.code !== "STEP_UP_REQUIRED") return null;
	const caller = await callerFrom(c);
	if (!caller.userId || !caller.directoryUserId || !caller.orgId) {
		return stepUpDenied(error.message);
	}
	try {
		const started = await StepUpService.begin(caller, "/org/agent-access");
		return stepUpDenied(error.message, started.authorize_url);
	} catch (beginError) {
		infoLogs("step-up state could not be stored", LogTypes.ERROR, "AgentVaultController");
		if (beginError instanceof ForbiddenError && beginError.code === "STEP_UP_REQUIRED") {
			return stepUpDenied(beginError.message);
		}
		return stepUpDenied("Step-up could not be started.");
	}
}

export class AgentVaultController {
	// ── Admin: machine identities ──────────────────────────────────────────

	public static readonly openBrokerSession = async (c: Context) => {
		const caller = await callerFrom(c);
		const body = await bodyOf(c);
		try {
			const deviceKey = await spkiFromDpopProof(c.req.header("DPoP") ?? "", caller.deviceJkt ?? "");
			const opened = await BrokerAgentService.open(caller, text(body.access), deviceKey);
			return c.json({
				id: opened.id,
				name: opened.name,
				expires_at: opened.expires_at.toISOString(),
			});
		} catch (error) {
			if (error instanceof BrokerStepUpRequiredError) {
				const challenge = error.challenge;
				return c.json(
					{
						error: error.message,
						code: error.code,
						authorize_url: challenge.authorize_url,
						state: challenge.state,
						device_code: challenge.device_code,
						user_code: challenge.user_code,
						interval: challenge.interval,
						expires_in: challenge.expires_in,
						client_id: challenge.client_id,
						token_url: challenge.token_url,
					},
					403,
				);
			}
			throw error;
		}
	};

	public static readonly createIdentity = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		const body = await bodyOf(c);
		try {
			const created = await MachineIdentityService.create(caller, {
				name: text(body.name),
				kind: (text(body.kind) || "") as "agent" | "ci",
				device_key: text(body.device_key),
				lifetime_seconds: typeof body.lifetime_seconds === "number" ? body.lifetime_seconds : undefined,
			});
			return c.json(created, 201);
		} catch (error) {
			const mapped = await stepUpResponse(c, error);
			if (mapped) return mapped;
			throw error;
		}
	};

	public static readonly listIdentities = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		return c.json({ identities: await MachineIdentityService.list(caller) });
	};

	public static readonly getIdentity = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		return c.json({ identity: await MachineIdentityService.get(caller, c.req.param("id")) });
	};

	public static readonly rotateIdentity = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		try {
			return c.json(await MachineIdentityService.rotate(caller, c.req.param("id")));
		} catch (error) {
			const mapped = await stepUpResponse(c, error);
			if (mapped) return mapped;
			throw error;
		}
	};

	public static readonly revokeIdentity = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		try {
			return c.json({ identity: await MachineIdentityService.revoke(caller, c.req.param("id")) });
		} catch (error) {
			const mapped = await stepUpResponse(c, error);
			if (mapped) return mapped;
			throw error;
		}
	};

	// ── Admin: policies ────────────────────────────────────────────────────

	public static readonly listPolicies = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		return c.json({ policies: await MachinePolicyService.list(caller, c.req.param("id")) });
	};

	public static readonly upsertPolicy = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		const body = await bodyOf(c);
		try {
			const policy = await MachinePolicyService.upsert(caller, c.req.param("id"), {
				project_id: text(body.project_id),
				env_id: text(body.env_id) || "*",
				path_prefix: text(body.path_prefix) || "/",
				action: (text(body.action) || "") as MachineIdentityPolicyAction,
			});
			return c.json({ policy }, 201);
		} catch (error) {
			const mapped = await stepUpResponse(c, error);
			if (mapped) return mapped;
			throw error;
		}
	};

	public static readonly removePolicy = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		try {
			await MachinePolicyService.remove(caller, c.req.param("id"), c.req.param("policyId"));
			return c.json({ removed: true });
		} catch (error) {
			const mapped = await stepUpResponse(c, error);
			if (mapped) return mapped;
			throw error;
		}
	};

	// ── Admin: agent audit ─────────────────────────────────────────────────

	// ── Admin: Access Groups (dashboard aliases; no token_vault scope) ─────

	public static readonly getConnectorCatalog = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		return c.json(AccessTreeService.catalog());
	};

	public static readonly listAccessGroups = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		const trees = await AccessTreeService.list(caller, c.req.query("q"));
		const brokers = await AccessTreeService.liveBrokers(caller);
		const counts = new Map<string, number>();
		for (const row of brokers) {
			const name = row.access_name ?? "";
			if (!name) continue;
			counts.set(name, (counts.get(name) ?? 0) + 1);
		}
		return c.json({
			access_groups: trees.map(tree => ({
				...tree,
				live_broker_count: counts.get(tree.name) ?? 0,
			})),
		});
	};

	public static readonly getAccessGroup = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		const name = c.req.param("name");
		const tree = await AccessTreeService.get(caller, name);
		const liveBrokers = await AccessTreeService.liveBrokers(caller, name);
		return c.json({
			...tree,
			live_broker_count: liveBrokers.length,
			live_brokers: liveBrokers.map(row => ({
				id: row.id,
				name: row.name,
				access_name: row.access_name,
				device_key_hint: row.device_key_hint,
				token_expires_at: row.token_expires_at,
				status: row.status,
				credential: row.credential,
			})),
		});
	};

	public static readonly createAccessGroup = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		try {
			const created = await AccessTreeService.create(caller, await bodyOf(c));
			return c.json({ ...created, live_broker_count: 0 }, 201);
		} catch (error) {
			const mapped = await stepUpResponse(c, error);
			if (mapped) return mapped;
			throw error;
		}
	};

	public static readonly updateAccessGroup = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		try {
			const updated = await AccessTreeService.update(caller, c.req.param("name"), await bodyOf(c));
			const liveBrokers = await AccessTreeService.liveBrokers(caller, updated.name);
			return c.json({ ...updated, live_broker_count: liveBrokers.length });
		} catch (error) {
			const mapped = await stepUpResponse(c, error);
			if (mapped) return mapped;
			throw error;
		}
	};

	public static readonly deleteAccessGroup = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		try {
			return c.json(await AccessTreeService.remove(caller, c.req.param("name"), c.req.query("id")));
		} catch (error) {
			const mapped = await stepUpResponse(c, error);
			if (mapped) return mapped;
			throw error;
		}
	};

	public static readonly addAccessGroupIntegration = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		try {
			const created = await AccessTreeService.addIntegration(
				caller,
				c.req.param("name"),
				await bodyOf(c),
			);
			return c.json(created, 201);
		} catch (error) {
			const mapped = await stepUpResponse(c, error);
			if (mapped) return mapped;
			throw error;
		}
	};

	public static readonly startAccessGroupOAuth = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		try {
			const started = await AccessTreeService.oauthStart(
				caller,
				c.req.param("name"),
				c.req.param("integration"),
				{ redirect_uri: c.req.query("redirect_uri") },
			);
			return c.json(started);
		} catch (error) {
			const mapped = await stepUpResponse(c, error);
			if (mapped) return mapped;
			throw error;
		}
	};

	public static readonly completeAccessGroupOAuth = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		const body = await bodyOf(c);
		try {
			const done = await AccessTreeService.oauthCallback(
				caller,
				c.req.param("name"),
				c.req.param("integration"),
				{ code: text(body.code), redirect_uri: text(body.redirect_uri), state: text(body.state) },
			);
			return c.json(done);
		} catch (error) {
			const mapped = await stepUpResponse(c, error);
			if (mapped) return mapped;
			throw error;
		}
	};

	public static readonly updateAccessGroupIntegration = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		try {
			return c.json(
				await AccessTreeService.updateIntegration(
					caller,
					c.req.param("name"),
					c.req.param("id"),
					await bodyOf(c),
				),
			);
		} catch (error) {
			const mapped = await stepUpResponse(c, error);
			if (mapped) return mapped;
			throw error;
		}
	};

	public static readonly deleteAccessGroupIntegration = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		try {
			return c.json(
				await AccessTreeService.removeIntegration(caller, c.req.param("name"), c.req.param("id")),
			);
		} catch (error) {
			const mapped = await stepUpResponse(c, error);
			if (mapped) return mapped;
			throw error;
		}
	};

	public static readonly listAudit = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		const identityId = c.req.query("identity_id") || "";
		const action = c.req.query("action") || "";
		const decision = c.req.query("decision") || "";
		const fromBound = auditTimeBound(c.req.query("from") || "", "from");
		const toBound = auditTimeBound(c.req.query("to") || "", "to");
		const { DB } = await import("@/libs/db");
		const db = await DB.getInstance();
		let query = db.selectFrom("machine_identity_audit").selectAll().where("org_id", "=", caller.orgId);
		if (identityId) query = query.where("identity_id", "=", identityId);
		if (action) query = query.where("action", "=", action as MachineIdentityAuditAction);
		if (decision) query = query.where("decision", "=", decision as MachineIdentityAuditDecision);
		if (fromBound) query = query.where("created_at", ">=", fromBound);
		if (toBound) query = query.where("created_at", "<=", toBound);
		const entries = await query.orderBy("created_at", "desc").limit(200).execute();
		return c.json({ entries });
	};

	/** Start a browser step-up. The authorize URL carries a stored single-use state. */
	public static readonly beginStepUp = async (c: Context) => {
		const caller = await callerFrom(c);
		await assertAgentVaultAdmin(caller);
		const body = await bodyOf(c);
		const started = await StepUpService.begin(caller, body.return_path);
		return c.json(started);
	};

	/**
	 * Finish a CLI broker step-up. The caller must be the CLI session that
	 * started the device-code challenge and must present the access token that
	 * Atrium bound to that same DPoP key.
	 */
	public static readonly completeCliStepUp = async (c: Context) => {
		const caller = await callerFrom(c);
		const body = await bodyOf(c);
		const result = await StepUpService.completeCli(caller, {
			state: text(body.state),
			deviceCode: text(body.device_code),
			accessToken: text(body.access_token),
		});
		return c.json(result);
	};

	/**
	 * Finish a browser step-up. The Atrium code is exchanged and, when it is
	 * the same user, elevation is recorded for this session for 5 minutes.
	 */
	public static readonly exchangeStepUp = async (c: Context) => {
		const caller = await callerFrom(c);
		const body = await bodyOf(c);
		const result = await StepUpService.exchange(caller, {
			code: text(body.code),
			state: text(body.state),
			dpopProof: text(body.dpop_proof) || text(c.req.header("x-step-up-dpop")),
		});
		return c.json(result);
	};

	// ── Machine callers: the direct inject API ─────────────────────────────

	/**
	 * Gate for `POST /api/token_vault/access/:name/inject` and
	 * `GET /api/token_vault/access/:name/env`. A `miv1.` bearer token is fully
	 * handled here (device proof, deny-by-default policy, one audit row per
	 * call); anything else falls through to the normal user auth chain.
	 */
	public static readonly machineGate = (action: MachineIdentityPolicyAction) => {
		return async (c: Context, next: Next) => {
			const header = c.req.header("authorization") || "";
			if (!header.toLowerCase().startsWith(`bearer ${MACHINE_TOKEN_PREFIX}.`)) return next();
			try {
				if (action === "inject") return await AgentVaultController.machineInject(c);
				return await AgentVaultController.machineEnv(c);
			} catch (error) {
				const mapped = await stepUpResponse(c, error);
				if (mapped) return mapped;
				if (error instanceof ForbiddenError) {
					const status = error.code === "MACHINE_TOKEN_INVALID" ||
						error.code === "MACHINE_TOKEN_EXPIRED" ||
						error.code === "MACHINE_IDENTITY_REVOKED"
						? 401
						: 403;
					return c.json({ error: error.message, code: error.code }, status as 401);
				}
				throw error;
			}
		};
	};

	private static machineCaller(
		identity: MachineIdentityRow,
	): TokenVaultCaller {
		return {
			// Vault access runs under the creating admin's org permissions; the
			// machine identity itself is the audited principal and is authorized
			// only by its deny-by-default policy.
			userId: identity.created_by,
			orgId: identity.org_id,
			authType: "machine_identity",
			clientId: identity.client_id,
			machineIdentityId: identity.id,
		};
	}

	/**
	 * The proof binds the request: method, the URL path plus search, and the
	 * raw body bytes are taken from the request itself, never from headers.
	 */
	private static deviceProofOf(c: Context, rawBody = ""): DeviceProof {
		const url = new URL(c.req.url);
		return {
			method: c.req.method,
			path: `${url.pathname}${url.search}`,
			body: rawBody,
			deviceProof: c.req.header("x-device-proof") || "",
			deviceTimestamp: c.req.header("x-device-timestamp") || "",
		};
	}

	private static async authenticate(
		c: Context,
		action: MachineIdentityPolicyAction,
		rawBody: string,
	): Promise<MachineIdentityRow> {
		const header = c.req.header("authorization") || "";
		const token = header.replace(/^bearer\s+/i, "").trim();
		return MachineIdentityService.verifyToken(token, AgentVaultController.deviceProofOf(c, rawBody), action);
	}

	private static async denyCall(
		identity: MachineIdentityRow,
		action: MachineIdentityPolicyAction,
		path: string,
		reason: string,
		projectId = "",
		envId = "",
	) {
		await MachineIdentityService.writeAudit({
			org_id: identity.org_id,
			identity_id: identity.id,
			client_id: identity.client_id,
			project_id: projectId,
			env_id: envId,
			path: path.slice(0, 500),
			action: action === "inject" ? "machine_identity_inject" : "machine_identity_read",
			decision: "deny",
			reason,
		});
	}

	/**
	 * The grant is the access tree's application and environment, plus the
	 * canonical request path. A client project or environment that disagrees
	 * is a deny. The audit row records the tree's ids, not the claim.
	 */
	private static async authorizeResource(
		c: Context,
		identity: MachineIdentityRow,
		action: MachineIdentityPolicyAction,
		body: Record<string, unknown>,
	): Promise<
		| { ok: true; target: PolicyTarget }
		| { ok: false; status: 403; body: { error: string; code: string; reason: string } }
	> {
		const rawPath = text(body.path) || c.req.query("path") || "/";
		const canonical = canonicalizePath(rawPath);
		if (!canonical) {
			await AgentVaultController.denyCall(identity, action, rawPath, "path_invalid");
			throw new ValidationError("path is invalid.", "MACHINE_POLICY_PATH_INVALID");
		}
		let scope: { appId: string | null; envTypeId: string | null };
		try {
			scope = await AccessTreeService.machineScope(identity.org_id, c.req.param("name"));
		} catch (error) {
			if (error instanceof NotFoundError) {
				await AgentVaultController.denyCall(identity, action, canonical, "tree_not_found");
			}
			throw error;
		}
		const treeEnv = scope.envTypeId ?? "*";
		const denied = (reason: string) => ({
			ok: false as const,
			status: 403 as const,
			body: {
				error: action === "inject"
					? "This machine identity may not inject here."
					: "This machine identity may not read here.",
				code: "MACHINE_POLICY_DENIED",
				reason,
			},
		});
		if (!scope.appId) {
			await AgentVaultController.denyCall(identity, action, canonical, "tree_unscoped", "", treeEnv);
			return denied("tree_unscoped");
		}
		const claimedProject = text(body.project_id) || c.req.query("project_id") || "";
		const claimedEnv = text(body.env_id) || c.req.query("env_id") || "";
		if (claimedProject && claimedProject !== scope.appId) {
			await AgentVaultController.denyCall(
				identity,
				action,
				canonical,
				"project_mismatch",
				scope.appId,
				treeEnv,
			);
			return denied("project_mismatch");
		}
		if (claimedEnv && claimedEnv !== "*" && claimedEnv !== treeEnv) {
			await AgentVaultController.denyCall(
				identity,
				action,
				canonical,
				"env_mismatch",
				scope.appId,
				treeEnv,
			);
			return denied("env_mismatch");
		}
		return {
			ok: true,
			target: {
				project_id: scope.appId,
				env_id: treeEnv,
				path: canonical,
				action,
			},
		};
	}

	/**
	 * The policy decision writes its audit row immediately only when the
	 * decision is a deny. An allow row is written by auditDecision strictly
	 * after the secret read has returned, so a vault or KMS throw can never
	 * leave an allow row behind.
	 */
	private static async decide(
		identity: MachineIdentityRow,
		target: PolicyTarget,
	) {
		const decision = await MachinePolicyService.evaluate(identity, target);
		if (!decision.allowed) {
			await AgentVaultController.auditDecision(identity, target, "deny", decision.reason);
		}
		return decision;
	}

	private static async auditDecision(
		identity: MachineIdentityRow,
		target: PolicyTarget,
		decision: MachineIdentityAuditDecision,
		reason: string,
	) {
		await MachineIdentityService.writeAudit({
			org_id: identity.org_id,
			identity_id: identity.id,
			client_id: identity.client_id,
			project_id: target.project_id,
			env_id: target.env_id,
			path: target.path,
			action: target.action === "inject" ? "machine_identity_inject" : "machine_identity_read",
			decision,
			reason,
		});
	}

	public static readonly machineInject = async (c: Context) => {
		// The raw body is read once and is both parsed and signed over as-is.
		const rawBody = await c.req.text().catch(() => "");
		let identity = await AgentVaultController.authenticate(c, "inject", rawBody);
		const { EntitlementService } = await import("@/services/entitlement.service");
		await EntitlementService.assertOrgFeature(identity.org_id, "agentic_vault");
		const body = jsonBodyOf(rawBody);
		const host = text(body.host);
		if (!host) throw new ValidationError("host is required.", "ACCESS_INJECT_INVALID");
		const proof = AgentVaultController.deviceProofOf(c, rawBody);
		const authz = await AgentVaultController.authorizeResource(c, identity, "inject", body);
		if (!authz.ok) return c.json(authz.body, authz.status);
		identity = await MachineIdentityService.assertCurrent(identity, proof, "inject");
		const decision = await AgentVaultController.decide(identity, authz.target);
		if (!decision.allowed) {
			return c.json(
				{ error: "This machine identity may not inject here.", code: "MACHINE_POLICY_DENIED", reason: decision.reason },
				403,
			);
		}
		let result: Awaited<ReturnType<typeof AccessTreeService.inject>>;
		try {
			result = await AccessTreeService.inject(AgentVaultController.machineCaller(identity), c.req.param("name"), {
				host,
				path: authz.target.path,
				query: AgentVaultController.queryRecordOf(body.query),
			});
		} catch (error) {
			// A vault or KMS throw is a failed read: one deny row, never an allow.
			await AgentVaultController.auditDecision(identity, authz.target, "deny", "secret_read_failed").catch(() => {
				infoLogs("machine identity audit write failed", LogTypes.ERROR, "AgentVaultController");
			});
			throw error;
		}
		// The allow row is written only after the secret read has returned.
		await AgentVaultController.auditDecision(identity, authz.target, "allow", decision.reason);
		return c.json(result);
	};

	public static readonly machineEnv = async (c: Context) => {
		const rawBody = await c.req.text().catch(() => "");
		let identity = await AgentVaultController.authenticate(c, "read", rawBody);
		const { EntitlementService } = await import("@/services/entitlement.service");
		await EntitlementService.assertOrgFeature(identity.org_id, "agentic_vault");
		const proof = AgentVaultController.deviceProofOf(c, rawBody);
		const authz = await AgentVaultController.authorizeResource(c, identity, "read", {});
		if (!authz.ok) return c.json(authz.body, authz.status);
		identity = await MachineIdentityService.assertCurrent(identity, proof, "read");
		const decision = await AgentVaultController.decide(identity, authz.target);
		if (!decision.allowed) {
			return c.json(
				{ error: "This machine identity may not read here.", code: "MACHINE_POLICY_DENIED", reason: decision.reason },
				403,
			);
		}
		let result: Awaited<ReturnType<typeof AccessTreeService.env>>;
		try {
			result = await AccessTreeService.env(
				AgentVaultController.machineCaller(identity),
				c.req.param("name"),
				authz.target.path,
			);
		} catch (error) {
			// A vault or KMS throw is a failed read: one deny row, never an allow.
			await AgentVaultController.auditDecision(identity, authz.target, "deny", "secret_read_failed").catch(() => {
				infoLogs("machine identity audit write failed", LogTypes.ERROR, "AgentVaultController");
			});
			throw error;
		}
		// The allow row is written only after the secret read has returned.
		await AgentVaultController.auditDecision(identity, authz.target, "allow", decision.reason);
		return c.json(result);
	};

	private static queryRecordOf(value: unknown): Record<string, string> {
		if (!value || typeof value !== "object" || Array.isArray(value)) return {};
		const out: Record<string, string> = {};
		for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
			if (typeof item === "string") out[key] = item;
		}
		return out;
	}
}
