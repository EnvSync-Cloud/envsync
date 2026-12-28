import { randomUUID } from "node:crypto";

import type { Selectable } from "kysely";

import { DB } from "@/libs/db";
import { NotFoundError, ValidationError } from "@/libs/errors";
import { AuditLogService } from "@/services/audit_log.service";
import {
	assertStepUp,
	canonicalizePath,
	MachineIdentityService,
	pathMatchesPrefix,
	type MachineIdentityRow,
} from "@/services/machine-identity.service";
import type { TokenVaultCaller } from "@/services/token-vault.service";
import type { MachineIdentityPolicy, MachineIdentityPolicyAction } from "@/types/db";

export type MachineIdentityPolicyRow = Selectable<MachineIdentityPolicy>;

export type PolicyInput = {
	project_id: string;
	env_id?: string;
	path_prefix: string;
	action: MachineIdentityPolicyAction;
};

export type PolicyTarget = {
	project_id: string;
	env_id: string;
	path: string;
	action: MachineIdentityPolicyAction;
};

export type PolicyDecision = {
	allowed: boolean;
	reason: string;
	policy?: MachineIdentityPolicyRow;
};

/**
 * Deny-by-default evaluation. A request is allowed only when some policy
 * matches the project id exactly, the environment (`*` or the same id), the
 * action, and the canonical path at a segment boundary. Project `*` is not a
 * wildcard. `..` does not widen a prefix.
 */
export function evaluatePolicies(
	policies: MachineIdentityPolicyRow[],
	target: PolicyTarget,
): PolicyDecision {
	let sawNearMatch = false;
	for (const policy of policies) {
		if (policy.action !== target.action) continue;
		if (policy.project_id !== target.project_id) continue;
		if (policy.env_id !== "*" && policy.env_id !== target.env_id) continue;
		if (!pathMatchesPrefix(policy.path_prefix, target.path)) {
			sawNearMatch = true;
			continue;
		}
		return { allowed: true, reason: "matched_policy", policy };
	}
	if (policies.length === 0) return { allowed: false, reason: "no_policies" };
	if (sawNearMatch) return { allowed: false, reason: "path_mismatch" };
	return { allowed: false, reason: "no_matching_policy" };
}

async function assertPolicyScope(orgId: string, projectId: string, envId: string) {
	const db = await DB.getInstance();
	const app = await db
		.selectFrom("app")
		.select("id")
		.where("id", "=", projectId)
		.where("org_id", "=", orgId)
		.executeTakeFirst();
	if (!app) {
		throw new ValidationError(
			"project_id must be an application in this organization.",
			"MACHINE_POLICY_PROJECT_INVALID",
		);
	}
	if (envId === "*") return;
	const env = await db
		.selectFrom("env_type")
		.select(["id", "app_id"])
		.where("id", "=", envId)
		.where("org_id", "=", orgId)
		.executeTakeFirst();
	if (!env || env.app_id !== projectId) {
		throw new ValidationError(
			"env_id must be an environment of that application, or '*'.",
			"MACHINE_POLICY_ENV_INVALID",
		);
	}
}

export class MachinePolicyService {
	public static upsert = async (
		caller: TokenVaultCaller,
		identityId: string,
		input: PolicyInput,
	): Promise<MachineIdentityPolicyRow> => {
		assertStepUp(caller);
		const projectId = (input.project_id || "").trim();
		if (!projectId || projectId === "*") {
			throw new ValidationError(
				"project_id must be an application in this organization.",
				"MACHINE_POLICY_PROJECT_INVALID",
			);
		}
		const envId = (input.env_id || "*").trim() || "*";
		const pathPrefix = canonicalizePath(input.path_prefix || "/");
		if (!pathPrefix) {
			throw new ValidationError("path_prefix is invalid.", "MACHINE_POLICY_PATH_INVALID");
		}
		if (input.action !== "read" && input.action !== "inject") {
			throw new ValidationError("action must be 'read' or 'inject'.", "MACHINE_POLICY_ACTION_INVALID");
		}
		await assertPolicyScope(caller.orgId, projectId, envId);

		const db = await DB.getInstance();
		const identity = await db
			.selectFrom("machine_identity")
			.selectAll()
			.where("id", "=", identityId)
			.where("org_id", "=", caller.orgId)
			.executeTakeFirst();
		if (!identity) throw new NotFoundError("Machine identity not found.", "MACHINE_IDENTITY_NOT_FOUND");

		const now = new Date();
		const row = await db
			.insertInto("machine_identity_policy")
			.values({
				id: randomUUID(),
				org_id: caller.orgId,
				identity_id: identityId,
				project_id: projectId,
				env_id: envId,
				path_prefix: pathPrefix,
				action: input.action,
				created_by: caller.userId,
				created_at: now,
				updated_at: now,
			})
			.onConflict(oc =>
				oc
					.columns(["identity_id", "project_id", "env_id", "path_prefix", "action"])
					.doUpdateSet({ updated_at: now }),
			)
			.returningAll()
			.executeTakeFirstOrThrow();

		await MachinePolicyService.recordChange(caller, identity, row);
		return row;
	};

	public static list = async (
		caller: TokenVaultCaller,
		identityId: string,
	): Promise<MachineIdentityPolicyRow[]> => {
		const db = await DB.getInstance();
		return db
			.selectFrom("machine_identity_policy")
			.selectAll()
			.where("identity_id", "=", identityId)
			.where("org_id", "=", caller.orgId)
			.orderBy("created_at", "asc")
			.execute();
	};

	public static remove = async (caller: TokenVaultCaller, identityId: string, policyId: string) => {
		assertStepUp(caller);
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("machine_identity_policy")
			.selectAll()
			.where("id", "=", policyId)
			.where("identity_id", "=", identityId)
			.where("org_id", "=", caller.orgId)
			.executeTakeFirst();
		if (!row) throw new NotFoundError("Policy not found.", "MACHINE_POLICY_NOT_FOUND");

		await db
			.deleteFrom("machine_identity_policy")
			.where("id", "=", policyId)
			.where("org_id", "=", caller.orgId)
			.execute();

		const identity = await db
			.selectFrom("machine_identity")
			.selectAll()
			.where("id", "=", identityId)
			.where("org_id", "=", caller.orgId)
			.executeTakeFirst();
		if (identity) await MachinePolicyService.recordChange(caller, identity, row, "removed");
		return row;
	};

	/**
	 * Load an identity's policies and evaluate them for a request. Deny by
	 * default; the caller is responsible for writing the audit row with the
	 * returned decision and reason.
	 */
	public static evaluate = async (
		identity: MachineIdentityRow,
		target: PolicyTarget,
	): Promise<PolicyDecision> => {
		const db = await DB.getInstance();
		const policies = await db
			.selectFrom("machine_identity_policy")
			.selectAll()
			.where("identity_id", "=", identity.id)
			.where("org_id", "=", identity.org_id)
			.execute();
		return evaluatePolicies(policies, target);
	};

	private static recordChange = async (
		caller: TokenVaultCaller,
		identity: MachineIdentityRow,
		policy: MachineIdentityPolicyRow,
		mutation: "upserted" | "removed" = "upserted",
	) => {
		await AuditLogService.notifyAuditSystem({
			action: "machine_identity_policy_changed",
			org_id: caller.orgId,
			user_id: caller.userId,
			details: {
				identity_id: identity.id,
				client_id: identity.client_id,
				policy_id: policy.id,
				project_id: policy.project_id,
				env_id: policy.env_id,
				path_prefix: policy.path_prefix,
				policy_action: policy.action,
				mutation,
			},
			message: `Machine identity ${identity.name} policy ${mutation}`,
		}).catch(() => {});
		await MachineIdentityService.writeAudit({
			org_id: caller.orgId,
			identity_id: identity.id,
			client_id: identity.client_id,
			project_id: policy.project_id,
			env_id: policy.env_id,
			path: policy.path_prefix,
			action: "machine_identity_policy_changed",
			decision: "allow",
			reason: mutation,
		});
	};
}
