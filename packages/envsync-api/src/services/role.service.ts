import { v4 as uuidv4 } from "uuid";

import { cacheAside, invalidateCache } from "@/helpers/cache";
import { CacheKeys, CacheTTL } from "@/helpers/cache-keys";
import { DB } from "@/libs/db";
import { orNotFound, BusinessRuleError, ValidationError } from "@/libs/errors";
import { invalidateSessionToken } from "@/libs/kms/session-manager";
import { AuthorizationService } from "@/services/authorization.service";
import { OrgAdminGuardService } from "@/services/org-admin-guard.service";

function tokenVaultRoleGrants(role: { name: string; is_admin?: boolean | null; is_master?: boolean | null }) {
	const admin = Boolean(role.is_admin || role.is_master);
	const manager = role.name.trim().toLowerCase() === "manager";
	return {
		toggle_token_vault: admin,
		configure_token_vault: admin || manager,
	};
}

/** Admins and masters configure and call gateways. Managers can call, not configure. */
function aiGatewayRoleGrants(role: { name: string; is_admin?: boolean | null; is_master?: boolean | null }) {
	const admin = Boolean(role.is_admin || role.is_master);
	const manager = role.name.trim().toLowerCase() === "manager";
	return {
		use_ai_gateway: admin || manager,
		manage_ai_gateway: admin,
	};
}

export class RoleService {
	public static createRole = async ({
		name,
		org_id,
		can_edit,
		can_view,
		have_api_access,
		have_billing_options,
		have_webhook_access,
		have_gpg_access,
		have_cert_access,
		have_audit_access,
		can_manage_agent_dcr = false,
		is_admin,
		is_master,
		color,
	}: {
		name: string;
		org_id: string;
		can_edit: boolean;
		can_view: boolean;
		have_api_access: boolean;
		have_billing_options: boolean;
		have_webhook_access: boolean;
		have_gpg_access: boolean;
		have_cert_access: boolean;
		have_audit_access: boolean;
		can_manage_agent_dcr?: boolean;
		is_admin: boolean;
		is_master: boolean;
		color: string;
	}) => {
		const db = await DB.getInstance();

		const { id } = await db
			.insertInto("org_role")
			.values({
				id: uuidv4(),
				name,
				color: color || "#000000", // Default color, can be changed later
				org_id,
				can_edit,
				can_view,
				have_api_access,
				have_billing_options,
				have_webhook_access,
				have_gpg_access,
				have_cert_access,
				have_audit_access,
				can_manage_agent_dcr,
				is_admin,
				is_master,
				...tokenVaultRoleGrants({ name, is_admin, is_master }),
				...aiGatewayRoleGrants({ name, is_admin, is_master }),
				created_at: new Date(),
				updated_at: new Date(),
			})
			.returning("id")
			.executeTakeFirstOrThrow();

		await invalidateCache(CacheKeys.rolesByOrg(org_id));

		return { id, name };
	};

	public static createDefaultRoles = async (org_id: string) => {
		const db = await DB.getInstance();

		const rawRoles = [
			{
				name: "Org Admin",
				can_edit: true,
				can_view: true,
				have_api_access: true,
				have_billing_options: true,
				have_webhook_access: true,
				have_gpg_access: true,
				have_cert_access: true,
				have_audit_access: true,
				can_manage_agent_dcr: true,
				is_admin: true,
				is_master: true,
				color: "#FF5733", // Example color for Org Admin
			},
			{
				name: "Billing Admin",
				can_edit: false,
				can_view: false,
				have_api_access: false,
				have_billing_options: true,
				have_webhook_access: false,
				have_gpg_access: false,
				have_cert_access: false,
				have_audit_access: false,
				can_manage_agent_dcr: false,
				is_admin: false,
				color: "#33FF57", // Example color for Billing Admin
			},
			{
				name: "Manager",
				can_edit: true,
				can_view: true,
				have_api_access: true,
				have_billing_options: false,
				have_webhook_access: true,
				have_gpg_access: false,
				have_cert_access: false,
				have_audit_access: true,
				can_manage_agent_dcr: true,
				is_admin: false,
				color: "#3357FF", // Example color for Manager
			},
			{
				name: "Developer",
				can_edit: true,
				can_view: true,
				have_api_access: false,
				have_billing_options: false,
				have_webhook_access: false,
				have_gpg_access: false,
				have_cert_access: false,
				have_audit_access: false,
				can_manage_agent_dcr: false,
				is_admin: false,
				color: "#572F13", // Example color for Developer
			},
			{
				name: "Viewer",
				can_edit: false,
				can_view: true,
				have_api_access: false,
				have_billing_options: false,
				have_webhook_access: false,
				have_gpg_access: false,
				have_cert_access: false,
				have_audit_access: false,
				can_manage_agent_dcr: false,
				is_admin: false,
				color: "#FF33A1", // Example color for Viewer
			},
		];

		const roleInserts = rawRoles.map(role => ({
			id: uuidv4(),
			...role,
			...tokenVaultRoleGrants(role),
			...aiGatewayRoleGrants(role),
			org_id,
			created_at: new Date(),
			updated_at: new Date(),
		}));

		const roles = await db
			.insertInto("org_role")
			.values(roleInserts)
			.returning("name")
			.returning("id")
			.execute();

		await invalidateCache(CacheKeys.rolesByOrg(org_id));

		return roles;
	};

	public static getRole = async (id: string) => {
		return cacheAside(CacheKeys.role(id), CacheTTL.LONG, async () => {
			const db = await DB.getInstance();

			const role = await orNotFound(
				db
					.selectFrom("org_role")
					.selectAll()
					.where("id", "=", id)
					.executeTakeFirstOrThrow(),
				"Role",
				id,
			);

			return role;
		});
	};

	public static getRoles = async (org_id: string, page = 1, per_page = 50) => {
		const db = await DB.getInstance();

		const role = await db
			.selectFrom("org_role")
			.selectAll()
			.where("org_id", "=", org_id)
			.limit(per_page)
			.offset((page - 1) * per_page)
			.execute();

		return role;
	};

	public static getRoleStats = async (org_id: string) => {
		const db = await DB.getInstance();

		const stats = await db
			.selectFrom("org_role")
			.selectAll()
			.where("org_id", "=", org_id)
			.execute();

		return {
			admin_access_count: stats.filter(role => role.is_admin).length,
			billing_access_count: stats.filter(role => role.have_billing_options).length,
			api_access_count: stats.filter(role => role.have_api_access).length,
			webhook_access_count: stats.filter(role => role.have_webhook_access).length,
			gpg_access_count: stats.filter(role => role.have_gpg_access).length,
			cert_access_count: stats.filter(role => role.have_cert_access).length,
			audit_access_count: stats.filter(role => role.have_audit_access).length,
			view_access_count: stats.filter(role => role.can_view).length,
			edit_access_count: stats.filter(role => role.can_edit).length,
			total_roles: stats.length,
		};
	};

	public static updateRole = async (
		id: string,
		org_id: string,
		data: {
			name?: string;
			can_edit?: boolean;
			can_view?: boolean;
			have_api_access?: boolean;
			have_billing_options?: boolean;
			have_webhook_access?: boolean;
			have_gpg_access?: boolean;
			have_cert_access?: boolean;
			have_audit_access?: boolean;
			is_admin?: boolean;
			is_master?: boolean;
			color?: string;
		},
	) => {
		const db = await DB.getInstance();

		// is_master is not allowed to be updated after creation
		if (data.is_master !== undefined) {
			throw new BusinessRuleError("is_master cannot be updated after creation");
		}

		const write = (executor: typeof db) =>
			executor
				.updateTable("org_role")
				.set({
					...data,
					updated_at: new Date(),
				})
				.where("id", "=", id)
				.where("is_master", "=", false)
				.where("org_id", "=", org_id)
				.execute();
		if (data.is_admin === false) {
			await OrgAdminGuardService.writeKeepingAdmin(org_id, { type: "role_demoted", role_id: id }, write);
		} else {
			await write(db);
		}

		// Re-sync FGA tuples for all users with this role
		await AuthorizationService.resyncAllUsersWithRole(id, org_id);

		const [usersWithRole, usersInTeamsWithRole] = await Promise.all([
			db
				.selectFrom("users")
				.select("id")
				.where("org_id", "=", org_id)
				.where("role_id", "=", id)
				.execute(),
			db
				.selectFrom("team_members")
				.innerJoin("teams", "teams.id", "team_members.team_id")
				.select("team_members.user_id")
				.where("teams.org_id", "=", org_id)
				.where("teams.role_id", "=", id)
				.execute(),
		]);
		for (const user of [...usersWithRole, ...usersInTeamsWithRole]) {
			invalidateSessionToken("id" in user ? user.id : user.user_id, org_id);
		}

		await invalidateCache(CacheKeys.role(id), CacheKeys.rolesByOrg(org_id));
	};

	public static deleteRole = async (id: string, org_id: string) => {
		const db = await DB.getInstance();

		// is_master role cannot be deleted
		const role = await orNotFound(
			db
				.selectFrom("org_role")
				.selectAll()
				.where("id", "=", id)
				.where("org_id", "=", org_id)
				.executeTakeFirstOrThrow(),
			"Role",
			id,
		);

		if (role.is_master) {
			throw new BusinessRuleError("Cannot delete master role");
		}

		await db.transaction().execute(async trx => {
			// The foreign key deletes everyone who holds the role along with it. The lock keeps the role
			// from being given to someone between the check and the delete.
			await trx.selectFrom("org_role").select("id").where("id", "=", id).forUpdate().execute();
			const [user, team] = await Promise.all([
				trx.selectFrom("users").select("id").where("role_id", "=", id).executeTakeFirst(),
				trx.selectFrom("teams").select("id").where("role_id", "=", id).executeTakeFirst(),
			]);
			if (user || team) {
				throw new BusinessRuleError(
					"This role is still assigned. Give its people and teams another role first.",
					409,
					"ROLE_IN_USE",
				);
			}
			await trx.deleteFrom("org_role").where("id", "=", id).executeTakeFirstOrThrow();
		});

		await invalidateCache(CacheKeys.role(id), CacheKeys.rolesByOrg(org_id));
	};

	public static checkPermission = async (
		role_id: string,
		permission:
			| "can_edit"
			| "can_view"
			| "have_api_access"
			| "have_billing_options"
			| "have_webhook_access"
			| "have_gpg_access"
			| "have_cert_access"
			| "have_audit_access"
			| "can_manage_agent_dcr"
			| "is_admin"
			| "is_master"
			| "toggle_token_vault"
			| "configure_token_vault"
			| "use_ai_gateway"
			| "manage_ai_gateway",
	) => {
		const role = await RoleService.getRole(role_id);

		if (!role) {
			throw new ValidationError("Role not found");
		}

		if (role.is_master) {
			return true; // Master role has all permissions
		}

		if (role.is_admin && permission !== "is_master") {
			return true; // Admin role has all permissions except is_master
		}

		if (permission === "can_manage_agent_dcr") {
			return role.can_manage_agent_dcr === true || role.name === "Manager";
		}

		// Check if the permission exists on the role
		if (role[permission] === undefined) {
			throw new ValidationError(`Permission ${permission} does not exist on role`);
		}

		return role[permission];
	};
}
