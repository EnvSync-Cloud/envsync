import { v4 as uuidv4 } from "uuid";

import { DB } from "envsync-api/ports/db";
import { ForbiddenError, ValidationError } from "envsync-api/ports/errors";
import infoLogs, { LogTypes } from "envsync-api/ports/logger";
import { AuditLogService } from "envsync-api/ports/services";

export type VaultPolicyAction = "issue" | "use" | "revoke" | "rotate" | "inject";

export const VAULT_POLICY_ACTIONS: VaultPolicyAction[] = ["issue", "use", "revoke", "rotate", "inject"];

const WILDCARD = "*";

/**
 * Deny-by-default access policy for Agent Vault operations (issue, use,
 * revoke, rotate, inject).
 *
 * A call is allowed only when an `allow` row matches the subject, the action
 * and the resource exactly (or through `*`). An explicit `deny` row wins over
 * an allow, and a call with no matching row at all is denied.
 */
export class VaultPolicyService {
	private static matches(row: { subject: string; action: string; resource: string }, subject: string, action: string, resource: string) {
		const subjectMatch = row.subject === WILDCARD || row.subject === subject;
		const actionMatch = row.action === WILDCARD || row.action === action;
		const resourceMatch = row.resource === WILDCARD || row.resource === resource;
		return subjectMatch && actionMatch && resourceMatch;
	}

	public static async isAllowed({
		org_id,
		subject,
		action,
		resource,
	}: {
		org_id: string;
		subject: string;
		action: VaultPolicyAction;
		resource: string;
	}) {
		if (!VAULT_POLICY_ACTIONS.includes(action)) {
			throw new ValidationError(`Invalid policy action: ${action}`);
		}
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("vault_access_policies")
			.select(["subject", "action", "resource", "effect"])
			.where("org_id", "=", org_id)
			.execute();

		let allowed = false;
		for (const row of rows) {
			if (!this.matches(row, subject, action, resource)) continue;
			// An explicit deny wins over any allow.
			if (row.effect === "deny") return false;
			allowed = true;
		}
		return allowed;
	}

	/**
	 * Throws 403 when the subject has no matching allow policy for this action
	 * on this resource. Deny by default. Every denial writes one audit row.
	 */
	public static async assertAllowed({
		org_id,
		subject,
		action,
		resource,
	}: {
		org_id: string;
		subject: string;
		action: VaultPolicyAction;
		resource: string;
	}) {
		const allowed = await this.isAllowed({ org_id, subject, action, resource });
		if (allowed) return;

		try {
			await AuditLogService.notifyAuditSystem({
				action: "dynamic_secret_access_denied",
				org_id,
				user_id: subject,
				details: { subject, action, resource, decision: "deny", reason: "no_matching_policy" },
				message: `Denied ${action} on "${resource}": no matching allow policy.`,
			});
		} catch (error) {
			// A deny must stay a clean 403 even if the audit row cannot be written
			// (the subject may not be a user id).
			infoLogs(
				`Failed to write access-denied audit row: ${error instanceof Error ? error.message : "unknown error"}`,
				LogTypes.ERROR,
				"VaultPolicyService",
			);
		}

		throw new ForbiddenError(
			`No ${action} policy allows subject "${subject}" on "${resource}"`,
			"POLICY_DENIED",
		);
	}

	public static async createPolicy({
		org_id,
		subject,
		action,
		resource,
		effect = "allow",
		created_by,
	}: {
		org_id: string;
		subject: string;
		action: VaultPolicyAction;
		resource: string;
		effect?: "allow" | "deny";
		created_by?: string | null;
	}) {
		if (!VAULT_POLICY_ACTIONS.includes(action)) {
			throw new ValidationError(`Invalid policy action: ${action}. Must be one of: ${VAULT_POLICY_ACTIONS.join(", ")}`);
		}
		if (!subject || !resource) {
			throw new ValidationError("Policy subject and resource are required");
		}

		const db = await DB.getInstance();
		const id = uuidv4();
		const row = await db
			.insertInto("vault_access_policies")
			.values({
				id,
				org_id,
				subject,
				action,
				resource,
				effect,
				created_by: created_by ?? null,
				created_at: new Date(),
				updated_at: new Date(),
			})
			.returningAll()
			.executeTakeFirstOrThrow();

		infoLogs(`Created vault access policy ${id} for org ${org_id}`, LogTypes.LOGS, "VaultPolicyService");
		return row;
	}

	public static async listPolicies(org_id: string) {
		const db = await DB.getInstance();
		return db.selectFrom("vault_access_policies").selectAll().where("org_id", "=", org_id).orderBy("created_at", "desc").execute();
	}

	public static async deletePolicy(id: string, org_id: string) {
		const db = await DB.getInstance();
		await db.deleteFrom("vault_access_policies").where("id", "=", id).where("org_id", "=", org_id).execute();
		return { id, message: "Policy deleted successfully" };
	}
}
