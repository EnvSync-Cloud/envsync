import type { Transaction } from "kysely";

import { DB } from "@/libs/db";
import { BusinessRuleError } from "@/libs/errors";
import type { Database } from "@/types/db";

/** A change that may take admin away from someone. */
type AdminChange =
	| { type: "user_removed"; user_id: string }
	| { type: "user_role"; user_id: string; role_id: string }
	| { type: "team_member_removed"; team_id: string; user_id: string }
	/** Null when the team loses its role, or is deleted. */
	| { type: "team_role"; team_id: string; role_id: string | null }
	| { type: "role_demoted"; role_id: string };

export class OrgAdminGuardService {
	/**
	 * Writes a change, unless it would leave the organization without anyone who can administer it.
	 * `write` must use the transaction it is given.
	 */
	public static async writeKeepingAdmin(
		org_id: string,
		change: AdminChange,
		write: (trx: Transaction<Database>) => Promise<unknown>,
	) {
		const db = await DB.getInstance();
		await db.transaction().execute(async trx => {
			// One change at a time per organization. Otherwise two admins who demote each other at the
			// same moment each still see the other one as the admin who remains.
			await trx.selectFrom("orgs").select("id").where("id", "=", org_id).forNoKeyUpdate().execute();
			await this.ensureOrgKeepsAdmin(trx, org_id, change);
			await write(trx);
		});
	}

	private static async ensureOrgKeepsAdmin(db: Transaction<Database>, org_id: string, change: AdminChange) {
		const [roles, users, memberships] = await Promise.all([
			db
				.selectFrom("org_role")
				.select(["id", "is_admin", "is_master"])
				.where("org_id", "=", org_id)
				.execute(),
			db
				.selectFrom("users")
				.select(["id", "role_id"])
				.where("org_id", "=", org_id)
				.where("is_active", "=", true)
				.execute(),
			db
				.selectFrom("team_members")
				.innerJoin("teams", "teams.id", "team_members.team_id")
				.select(["team_members.user_id", "team_members.team_id", "teams.role_id"])
				.where("teams.org_id", "=", org_id)
				.execute(),
		]);

		const adminRoles = new Set(
			roles
				.filter(
					role =>
						role.is_master ||
						(role.is_admin && !(change.type === "role_demoted" && change.role_id === role.id)),
				)
				.map(role => role.id),
		);
		const teamAdmins = new Set(
			memberships
				.filter(({ user_id, team_id, role_id: current }) => {
					if (change.type === "team_member_removed" && change.team_id === team_id && change.user_id === user_id) {
						return false;
					}
					const role_id = change.type === "team_role" && change.team_id === team_id ? change.role_id : current;
					return Boolean(role_id && adminRoles.has(role_id));
				})
				.map(({ user_id }) => user_id),
		);
		const adminRemains = users.some(({ id, role_id: current }) => {
			if (change.type === "user_removed" && change.user_id === id) return false;
			const role_id = change.type === "user_role" && change.user_id === id ? change.role_id : current;
			return adminRoles.has(role_id) || teamAdmins.has(id);
		});

		if (!adminRemains) {
			throw new BusinessRuleError(
				"At least one org admin must remain in the organization.",
				409,
				"LAST_ORG_ADMIN_REQUIRED",
			);
		}
	}
}
