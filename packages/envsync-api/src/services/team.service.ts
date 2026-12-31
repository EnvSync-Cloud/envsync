import { v4 as uuidv4 } from "uuid";

import { cacheAside, invalidateCache } from "@/helpers/cache";
import { CacheKeys, CacheTTL } from "@/helpers/cache-keys";
import { DB } from "@/libs/db";
import { orNotFound } from "@/libs/errors";
import { runSaga } from "@/helpers/saga";
import { invalidateSessionToken } from "@/libs/kms/session-manager";
import { AuthorizationService } from "@/services/authorization.service";
import { OrgAdminGuardService } from "@/services/org-admin-guard.service";

export class TeamService {
	public static createTeam = async ({
		name,
		org_id,
		description,
		color,
	}: {
		name: string;
		org_id: string;
		description?: string;
		color?: string;
	}) => {
		let teamId: string | undefined;
		let teamRow: Record<string, unknown> | undefined;
		await runSaga("createTeam", {}, [
			{
				name: "db-insert",
				execute: async () => {
					const db = await DB.getInstance();
					const result = await db
						.insertInto("teams")
						.values({
							id: uuidv4(),
							name,
							org_id,
							description: description || null,
							color: color || "#000000",
							created_at: new Date(),
							updated_at: new Date(),
						})
						.returningAll()
						.executeTakeFirstOrThrow();
					teamRow = result;
					teamId = result.id;
				},
				compensate: async () => {
					if (teamId) {
						const db = await DB.getInstance();
						await db.deleteFrom("teams").where("id", "=", teamId).execute();
					}
				},
			},
			{
				name: "fga-write",
				execute: async () => {
					await AuthorizationService.writeTeamOrgRelation(teamId!, org_id);
				},
				compensate: async () => {
					if (teamId) {
						await AuthorizationService.deleteResourceTuples("team", teamId);
					}
				},
			},
			{
				name: "cache-invalidate",
				execute: async () => {
					await invalidateCache(CacheKeys.teamsByOrg(org_id));
				},
			},
		]);

		return teamRow!;
	};

	public static getTeam = async (id: string) => {
		return cacheAside(CacheKeys.team(id), CacheTTL.SHORT, async () => {
			const db = await DB.getInstance();

			const team = await orNotFound(
				db
					.selectFrom("teams")
					.selectAll()
					.where("id", "=", id)
					.executeTakeFirstOrThrow(),
				"Team",
				id,
			);

			return team;
		});
	};

	public static getTeamsByOrg = async (org_id: string, page = 1, per_page = 50) => {
		const db = await DB.getInstance();

		const teams = await db
			.selectFrom("teams")
			.selectAll()
			.where("org_id", "=", org_id)
			.limit(per_page)
			.offset((page - 1) * per_page)
			.execute();

		return teams;
	};

	public static updateTeam = async (
		id: string,
		data: {
			name?: string;
			description?: string;
			color?: string;
		},
	) => {
		const db = await DB.getInstance();

		// Fetch team to get org_id for invalidation
		const team = await orNotFound(
			db
				.selectFrom("teams")
				.select("org_id")
				.where("id", "=", id)
				.executeTakeFirstOrThrow(),
			"Team",
			id,
		);

		await db
			.updateTable("teams")
			.set({
				...data,
				updated_at: new Date(),
			})
			.where("id", "=", id)
			.execute();

		await invalidateCache(CacheKeys.team(id), CacheKeys.teamsByOrg(team.org_id));
	};

	public static deleteTeam = async (id: string) => {
		const db = await DB.getInstance();

		const team = await orNotFound(
			db
				.selectFrom("teams")
				.select("org_id")
				.where("id", "=", id)
				.executeTakeFirstOrThrow(),
			"Team",
			id,
		);

		const members = await db
			.selectFrom("team_members")
			.select("user_id")
			.where("team_id", "=", id)
			.execute();

		await runSaga("deleteTeam", {}, [
			{
				name: "db-delete",
				execute: async () => {
					await OrgAdminGuardService.writeKeepingAdmin(
						team.org_id,
						{ type: "team_role", team_id: id, role_id: null },
						async trx => {
							await trx.deleteFrom("teams").where("id", "=", id).executeTakeFirstOrThrow();
							// Inside the transaction, so that the team is still there to delete again if this fails.
							await Promise.all(members.map(m => AuthorizationService.removeTeamMember(id, m.user_id)));
						},
					);
				},
			},
			{
				name: "fga-cleanup",
				execute: async () => {
					await AuthorizationService.deleteResourceTuples("team", id);
				},
			},
			{
				name: "cache-invalidate",
				execute: async () => {
					await invalidateCache(
						CacheKeys.team(id),
						CacheKeys.teamsByOrg(team.org_id),
						CacheKeys.teamMembers(id),
					);
				},
			},
		]);
	};

	public static getTeamMembers = async (team_id: string) => {
		return cacheAside(CacheKeys.teamMembers(team_id), CacheTTL.SHORT, async () => {
			const db = await DB.getInstance();

			const members = await db
				.selectFrom("team_members")
				.innerJoin("users", "users.id", "team_members.user_id")
				.select([
					"team_members.id",
					"team_members.user_id",
					"team_members.created_at",
					"users.full_name",
					"users.email",
					"users.profile_picture_url",
				])
				.where("team_members.team_id", "=", team_id)
				.execute();

			return members;
		});
	};

	public static addTeamMember = async (team_id: string, user_id: string) => {
		const team = await this.getTeam(team_id);
		let memberRow: Record<string, unknown> | undefined;
		await runSaga("addTeamMember", {}, [
			{
				name: "db-insert",
				execute: async () => {
					const db = await DB.getInstance();
					memberRow = await db
						.insertInto("team_members")
						.values({
							id: uuidv4(),
							team_id,
							user_id,
							created_at: new Date(),
						})
						.returningAll()
						.executeTakeFirstOrThrow();
				},
				compensate: async () => {
					const db = await DB.getInstance();
					await db.deleteFrom("team_members")
						.where("team_id", "=", team_id)
						.where("user_id", "=", user_id)
						.execute();
				},
			},
			{
				name: "fga-write",
				execute: async () => {
					await AuthorizationService.addTeamMember(team_id, user_id);
				},
				compensate: async () => {
					await AuthorizationService.removeTeamMember(team_id, user_id);
				},
			},
			{
				name: "cache-invalidate",
				execute: async () => {
					await invalidateCache(CacheKeys.teamMembers(team_id));
					invalidateSessionToken(user_id, team.org_id);
				},
			},
		]);

		return memberRow!;
	};

	public static removeTeamMember = async (team_id: string, user_id: string) => {
		const team = await this.getTeam(team_id);
		await runSaga("removeTeamMember", {}, [
			{
				name: "db-delete",
				execute: async () => {
					await OrgAdminGuardService.writeKeepingAdmin(
						team.org_id,
						{ type: "team_member_removed", team_id, user_id },
						trx =>
							trx
								.deleteFrom("team_members")
								.where("team_id", "=", team_id)
								.where("user_id", "=", user_id)
								.executeTakeFirstOrThrow(),
					);
				},
			},
			{
				name: "fga-remove",
				execute: async () => {
					await AuthorizationService.removeTeamMember(team_id, user_id);
				},
			},
			{
				name: "cache-invalidate",
				execute: async () => {
					await invalidateCache(CacheKeys.teamMembers(team_id));
					invalidateSessionToken(user_id, team.org_id);
				},
			},
		]);
	};

	/** Comes before the change of permissions, because a refused change must leave them alone. */
	private static writeRole = (team_id: string, org_id: string, role_id: string | null) =>
		OrgAdminGuardService.writeKeepingAdmin(org_id, { type: "team_role", team_id, role_id }, trx =>
			trx
				.updateTable("teams")
				.set({
					role_id,
					updated_at: new Date(),
				})
				.where("id", "=", team_id)
				.execute(),
		);

	public static assignRole = async (team_id: string, role_id: string) => {
		const db = await DB.getInstance();
		const team = await this.getTeam(team_id);
		const role = await db
			.selectFrom("org_role")
			.select(["id", "org_id", "name"])
			.where("id", "=", role_id)
			.executeTakeFirstOrThrow();

		if (role.org_id !== team.org_id) {
			throw new Error("Role does not belong to the same organization.");
		}

		await this.writeRole(team_id, team.org_id, role_id);
		await AuthorizationService.removeTeamOrgPermissions(team_id, team.org_id);
		await AuthorizationService.assignRoleToTeam(team_id, team.org_id, role_id);

		const members = await db
			.selectFrom("team_members")
			.select("user_id")
			.where("team_id", "=", team_id)
			.execute();
		for (const member of members) {
			invalidateSessionToken(member.user_id, team.org_id);
		}

		await invalidateCache(CacheKeys.team(team_id), CacheKeys.teamsByOrg(team.org_id));
		return { team_id, role_id, role_name: role.name };
	};

	public static unassignRole = async (team_id: string) => {
		const db = await DB.getInstance();
		const team = await this.getTeam(team_id);

		await this.writeRole(team_id, team.org_id, null);
		await AuthorizationService.removeTeamOrgPermissions(team_id, team.org_id);

		const members = await db
			.selectFrom("team_members")
			.select("user_id")
			.where("team_id", "=", team_id)
			.execute();
		for (const member of members) {
			invalidateSessionToken(member.user_id, team.org_id);
		}

		await invalidateCache(CacheKeys.team(team_id), CacheKeys.teamsByOrg(team.org_id));
		return { team_id };
	};
}
