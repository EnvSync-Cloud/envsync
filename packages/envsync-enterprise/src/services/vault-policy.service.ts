import { v4 as uuidv4 } from "uuid";

import { DB } from "envsync-api/ports/db";
import { ForbiddenError, NotFoundError, ValidationError } from "envsync-api/ports/errors";
import infoLogs, { LogTypes } from "envsync-api/ports/logger";
import { AuditLogService } from "envsync-api/ports/services";

export type VaultPolicyAction = "issue" | "use" | "revoke" | "rotate" | "inject";

export const VAULT_POLICY_ACTIONS: VaultPolicyAction[] = ["issue", "use", "revoke", "rotate", "inject"];

const WILDCARD = "*";

/** Why a call was denied: an explicit deny row, or no matching row at all. */
type DenyReason = "explicit_deny" | "no_matching_policy";

/**
 * Deny-by-default access policy for Agent Vault operations (issue, use,
 * revoke, rotate, inject).
 *
 * A call is allowed only when an `allow` row matches the subject, the action
 * and the resource exactly. A stored `*` in any of the three fields matches
 * nothing (wildcards fail closed). An explicit `deny` row wins over an allow,
 * and a call with no matching row at all is denied.
 */
export class VaultPolicyService {
	private static matches(row: { subject: string; action: string; resource: string }, subject: string, action: string, resource: string) {
		// A stored "*" fails closed: it matches no call at all, so a legacy
		// wildcard row can never widen access again.
		if (row.subject === WILDCARD || row.action === WILDCARD || row.resource === WILDCARD) {
			return false;
		}
		const subjectMatch = row.subject === subject;
		const actionMatch = row.action === action;
		const resourceMatch = row.resource === resource;
		return subjectMatch && actionMatch && resourceMatch;
	}

	private static async evaluate({
		org_id,
		subject,
		action,
		resource,
	}: {
		org_id: string;
		subject: string;
		action: VaultPolicyAction;
		resource: string;
	}): Promise<"allow" | DenyReason> {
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
			if (row.effect === "deny") return "explicit_deny";
			allowed = true;
		}
		return allowed ? "allow" : "no_matching_policy";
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
		const decision = await this.evaluate({ org_id, subject, action, resource });
		return decision === "allow";
	}

	/**
	 * Throws 403 when the subject has no matching allow policy for this action
	 * on this resource. Deny by default. Every denial writes one audit row
	 * with the reason: `explicit_deny` for a matching deny row, and
	 * `no_matching_policy` when no row matched.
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
		const decision = await this.evaluate({ org_id, subject, action, resource });
		if (decision === "allow") return;

		const message =
			decision === "explicit_deny"
				? `Denied ${action} on "${resource}": explicit deny policy.`
				: `Denied ${action} on "${resource}": no matching allow policy.`;

		try {
			await AuditLogService.notifyAuditSystem({
				action: "dynamic_secret_access_denied",
				org_id,
				user_id: subject,
				details: { subject, action, resource, decision: "deny", reason: decision },
				message,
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
		// A stored "*" matches nothing, so a new wildcard row is refused outright.
		if (subject === WILDCARD || resource === WILDCARD) {
			throw new ValidationError(
				'Policy subject and resource cannot be "*": a stored "*" matches nothing',
			);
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

	public static async updatePolicy({
		id,
		org_id,
		subject,
		action,
		resource,
		effect,
	}: {
		id: string;
		org_id: string;
		subject?: string;
		action?: VaultPolicyAction;
		resource?: string;
		effect?: "allow" | "deny";
	}) {
		const db = await DB.getInstance();
		const existing = await db
			.selectFrom("vault_access_policies")
			.selectAll()
			.where("id", "=", id)
			.where("org_id", "=", org_id)
			.executeTakeFirst();
		if (!existing) {
			throw new NotFoundError("VaultAccessPolicy", id);
		}

		const nextSubject = subject ?? existing.subject;
		const nextAction = action ?? (existing.action as VaultPolicyAction);
		const nextResource = resource ?? existing.resource;
		const nextEffect = effect ?? (existing.effect as "allow" | "deny");

		if (!VAULT_POLICY_ACTIONS.includes(nextAction)) {
			throw new ValidationError(`Invalid policy action: ${nextAction}. Must be one of: ${VAULT_POLICY_ACTIONS.join(", ")}`);
		}
		if (!nextSubject || !nextResource) {
			throw new ValidationError("Policy subject and resource are required");
		}
		if (nextSubject === WILDCARD || nextResource === WILDCARD) {
			throw new ValidationError(
				'Policy subject and resource cannot be "*": a stored "*" matches nothing',
			);
		}

		const row = await db
			.updateTable("vault_access_policies")
			.set({
				subject: nextSubject,
				action: nextAction,
				resource: nextResource,
				effect: nextEffect,
				updated_at: new Date(),
			})
			.where("id", "=", id)
			.where("org_id", "=", org_id)
			.returningAll()
			.executeTakeFirstOrThrow();

		infoLogs(`Updated vault access policy ${id} for org ${org_id}`, LogTypes.LOGS, "VaultPolicyService");
		return row;
	}

	public static async deletePolicy(id: string, org_id: string) {
		const db = await DB.getInstance();
		await db.deleteFrom("vault_access_policies").where("id", "=", id).where("org_id", "=", org_id).execute();
		return { id, message: "Policy deleted successfully" };
	}
}
