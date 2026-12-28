import type { Context } from "hono";

import { assertEntitled, stepUpAuthorizeUrl } from "envsync-api/ports/helpers";
import { ForbiddenError } from "envsync-api/ports/errors";
import { DynamicSecretService } from "../services/dynamic_secret.service";
import { EgressAllowlistService } from "../services/egress.service";
import { VaultPolicyService } from "../services/vault-policy.service";
import { AuditLogService, StepUpService } from "envsync-api/ports/services";

function text(value: unknown): string {
	return typeof value === "string" ? value : "";
}

function confirmationThumbprint(payload: Record<string, unknown> | null | undefined): string {
	const cnf = payload?.cnf;
	if (!cnf || typeof cnf !== "object") return "";
	const jkt = (cnf as { jkt?: unknown }).jkt;
	return typeof jkt === "string" ? jkt : "";
}

/**
 * Live elevation for egress add: JWT `elevated_until` **or** a live
 * `step_up_elevation` row (Atrium rc.25 does not emit the claim).
 */
async function elevatedUntilOf(c: Context): Promise<Date | null> {
	const payload = c.get("verified_jwt");
	const claims =
		payload && typeof payload === "object" && !Array.isArray(payload)
			? (payload as Record<string, unknown>)
			: null;
	let elevatedUntil: Date | null = null;
	if (claims && typeof claims.elevated_until === "number" && Number.isFinite(claims.elevated_until)) {
		elevatedUntil = new Date(claims.elevated_until * 1000);
	}
	const userId = text(c.get("user_id"));
	const directoryUserId = text(c.get("directory_user_id"));
	const orgId = text(c.get("org_id"));
	let sessionKey = text(c.get("dpop_jkt"));
	if (!sessionKey && claims) sessionKey = confirmationThumbprint(claims);
	if (!(elevatedUntil && elevatedUntil.getTime() > Date.now()) && userId && directoryUserId && orgId) {
		try {
			elevatedUntil = await StepUpService.liveElevation({
				userId,
				orgId,
				directoryUserId,
				sessionKey,
			});
		} catch (error) {
			if (!(error instanceof ForbiddenError) || error.code !== "STEP_UP_REQUIRED") throw error;
			elevatedUntil = null;
		}
	}
	return elevatedUntil;
}

export class DynamicSecretController {
	// ── Engines ────────────────────────────────────────────────────────────

	public static readonly createEngine = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");
		const user_id = c.get("user_id");
		const { engine_type, name, config, enabled } = await c.req.json();

		const engine = await DynamicSecretService.createEngine({
			org_id,
			engine_type,
			name,
			config,
			enabled,
		});

		await AuditLogService.notifyAuditSystem({
			action: "dynamic_secret_engine_created",
			org_id,
			user_id,
			details: { engine_id: engine.id, engine_type, name },
			message: `Dynamic secret engine "${name}" (${engine_type}) created.`,
		});

		return c.json(engine, 201);
	};

	public static readonly getEngine = async (c: Context) => {
		const org_id = c.get("org_id");
		const id = c.req.param("id");

		const engine = await DynamicSecretService.getEngine(id, org_id);
		return c.json(engine);
	};

	public static readonly getAllEngines = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");

		const engines = await DynamicSecretService.getAllEngines(org_id);
		return c.json(engines);
	};

	public static readonly updateEngine = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");
		const user_id = c.get("user_id");
		const id = c.req.param("id");
		const { name, config, enabled } = await c.req.json();

		const engine = await DynamicSecretService.updateEngine({
			id,
			org_id,
			name,
			config,
			enabled,
		});

		await AuditLogService.notifyAuditSystem({
			action: "dynamic_secret_engine_updated",
			org_id,
			user_id,
			details: { engine_id: id, name, enabled },
			message: `Dynamic secret engine "${engine.name}" updated.`,
		});

		return c.json(engine);
	};

	public static readonly deleteEngine = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");
		const user_id = c.get("user_id");
		const id = c.req.param("id");

		await DynamicSecretService.deleteEngine(id, org_id);

		await AuditLogService.notifyAuditSystem({
			action: "dynamic_secret_engine_deleted",
			org_id,
			user_id,
			details: { engine_id: id },
			message: `Dynamic secret engine deleted.`,
		});

		return c.json({ message: "Dynamic secret engine deleted successfully" });
	};

	// ── Leases ─────────────────────────────────────────────────────────────

	public static readonly createLease = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");
		const user_id = c.get("user_id");
		const engine_id = c.req.param("id");
		const { app_id, env_type_id, variable_key, ttl_seconds } = await c.req.json();

		const lease = await DynamicSecretService.createLease({
			engine_id,
			app_id,
			env_type_id,
			variable_key,
			ttl_seconds,
			org_id,
			subject: user_id,
		});

		return c.json(lease, 201);
	};

	public static readonly getLease = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");
		const user_id = c.get("user_id");
		const id = c.req.param("leaseId");

		const lease = await DynamicSecretService.getLease(id, org_id, user_id);
		return c.json(lease);
	};

	public static readonly getLeasesByEngine = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");
		const user_id = c.get("user_id");
		const engine_id = c.req.param("id");

		const leases = await DynamicSecretService.getLeasesByEngine(engine_id, org_id, user_id);
		return c.json(leases);
	};

	public static readonly revokeLease = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");
		const user_id = c.get("user_id");
		const lease_id = c.req.param("leaseId");

		const result = await DynamicSecretService.revokeLease(lease_id, org_id, user_id);

		return c.json(result);
	};

	public static readonly cleanupExpired = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");

		// The caller only ever sees their own org's count; the expiry worker
		// still sweeps every org on its own.
		const result = await DynamicSecretService.cleanupExpiredLeases(org_id);
		return c.json(result);
	};

	// ── Access policies ──────────────────────────────────────────────────

	public static readonly listPolicies = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");

		const policies = await VaultPolicyService.listPolicies(org_id);
		return c.json(policies);
	};

	public static readonly createPolicy = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");
		const user_id = c.get("user_id");
		const { subject, action, resource, effect } = await c.req.json();

		const policy = await VaultPolicyService.createPolicy({
			org_id,
			subject,
			action,
			resource,
			effect,
			created_by: user_id,
		});

		await AuditLogService.notifyAuditSystem({
			action: "vault_policy_created",
			org_id,
			user_id,
			details: { policy_id: policy.id, subject, action, resource, effect: effect ?? "allow" },
			message: `Vault access policy created (${action} on ${resource}).`,
		});

		return c.json(policy, 201);
	};

	public static readonly updatePolicy = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");
		const user_id = c.get("user_id");
		const policy_id = c.req.param("policyId");
		const { subject, action, resource, effect } = await c.req.json();

		const policy = await VaultPolicyService.updatePolicy({
			id: policy_id,
			org_id,
			subject,
			action,
			resource,
			effect,
		});

		await AuditLogService.notifyAuditSystem({
			action: "vault_policy_updated",
			org_id,
			user_id,
			details: { policy_id: policy.id, subject: policy.subject, action: policy.action, resource: policy.resource, effect: policy.effect },
			message: `Vault access policy updated (${policy.action} on ${policy.resource}).`,
		});

		return c.json(policy);
	};

	public static readonly deletePolicy = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");
		const user_id = c.get("user_id");
		const policy_id = c.req.param("policyId");

		const result = await VaultPolicyService.deletePolicy(policy_id, org_id);

		await AuditLogService.notifyAuditSystem({
			action: "vault_policy_deleted",
			org_id,
			user_id,
			details: { policy_id },
			message: "Vault access policy deleted.",
		});

		return c.json(result);
	};

	// ── Egress allowlist ─────────────────────────────────────────────────

	public static readonly listEgressHosts = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");

		const hosts = await EgressAllowlistService.listHosts(org_id);
		return c.json(hosts);
	};

	public static readonly addEgressHost = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");
		const user_id = c.get("user_id");
		const { host } = await c.req.json();

		try {
			const added = await EgressAllowlistService.addHost(
				{ orgId: org_id, elevatedUntil: await elevatedUntilOf(c) },
				String(host ?? ""),
				user_id,
			);

			await AuditLogService.notifyAuditSystem({
				action: "egress_host_added",
				org_id,
				user_id,
				details: { host: added.host },
				message: `Egress host ${added.host} added to the organization allowlist.`,
			});

			return c.json(added, 201);
		} catch (error) {
			if (error instanceof ForbiddenError && error.code === "STEP_UP_REQUIRED") {
				return c.json(
					{ error: error.message, code: "STEP_UP_REQUIRED", authorize_url: stepUpAuthorizeUrl() },
					403,
				);
			}
			throw error;
		}
	};

	public static readonly removeEgressHost = async (c: Context) => {
		await assertEntitled("dynamic_secrets");
		const org_id = c.get("org_id");
		const user_id = c.get("user_id");
		const host_id = c.req.param("hostId");

		const result = await EgressAllowlistService.removeHost(org_id, host_id);

		await AuditLogService.notifyAuditSystem({
			action: "egress_host_removed",
			org_id,
			user_id,
			details: { host_id },
			message: "Egress host removed from the organization allowlist.",
		});

		return c.json(result);
	};
}
