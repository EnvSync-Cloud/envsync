import { DB } from "@/libs/db";
import { maskedSecret } from "@/services/mcp/redaction";

async function projectInOrg(orgId: string, appId: string) {
	const db = await DB.getInstance();
	const app = await db
		.selectFrom("app")
		.select(["id", "org_id"])
		.where("id", "=", appId)
		.executeTakeFirst();
	return Boolean(app && app.org_id === orgId);
}

export async function listProjectRefs(orgId: string) {
	const db = await DB.getInstance();
	const projects = await db
		.selectFrom("app")
		.select(["id", "name"])
		.where("org_id", "=", orgId)
		.orderBy("name", "asc")
		.execute();
	return { projects };
}

export async function listEnvironmentRefs(orgId: string, appId: string) {
	if (!(await projectInOrg(orgId, appId))) return null;
	const db = await DB.getInstance();
	const environments = await db
		.selectFrom("env_type")
		.select(["id", "name", "app_id", "is_default", "is_protected"])
		.where("org_id", "=", orgId)
		.where("app_id", "=", appId)
		.orderBy("name", "asc")
		.execute();
	return { environments };
}

export async function listChangeRequestRefs(orgId: string) {
	const db = await DB.getInstance();
	const change_requests = await db
		.selectFrom("change_request")
		.select(["id", "app_id", "status", "title", "request_kind", "target_env_type_id", "created_at"])
		.where("org_id", "=", orgId)
		.orderBy("created_at", "desc")
		.limit(50)
		.execute();
	return { change_requests };
}

export async function listAgentChangeRefs(orgId: string) {
	const db = await DB.getInstance();
	const agent_changes = await db
		.selectFrom("mcp_change_request")
		.select(["id", "app_id", "env_type_id", "key", "operation", "status", "agent_client_id", "created_at"])
		.where("org_id", "=", orgId)
		.orderBy("created_at", "desc")
		.limit(50)
		.execute();
	return { agent_changes };
}

export async function listMemberRefs(orgId: string) {
	const db = await DB.getInstance();
	const members = await db
		.selectFrom("users")
		.select(["id", "full_name", "email", "role_id", "is_active"])
		.where("org_id", "=", orgId)
		.orderBy("full_name", "asc")
		.execute();
	return { members };
}

export async function listAuditRefs(orgId: string) {
	const db = await DB.getInstance();
	const events = await db
		.selectFrom("audit_log")
		.select(["id", "action", "user_id", "created_at"])
		.where("org_id", "=", orgId)
		.orderBy("created_at", "desc")
		.limit(50)
		.execute();
	return { events };
}

export async function listSecretRefs(orgId: string, appId: string, envTypeId: string) {
	if (!(await projectInOrg(orgId, appId))) return null;
	const db = await DB.getInstance();
	const rows = await db
		.selectFrom("mcp_secret")
		.select(["org_id", "app_id", "env_type_id", "key", "value"])
		.where("org_id", "=", orgId)
		.where("app_id", "=", appId)
		.where("env_type_id", "=", envTypeId)
		.orderBy("key", "asc")
		.execute();
	return {
		view: { secrets: rows.map(row => maskedSecret(row)) },
		stored: rows.map(row => row.value),
	};
}

export async function getSecretRef(orgId: string, appId: string, envTypeId: string, key: string) {
	if (!(await projectInOrg(orgId, appId))) return null;
	const db = await DB.getInstance();
	const row = await db
		.selectFrom("mcp_secret")
		.select(["org_id", "app_id", "env_type_id", "key", "value"])
		.where("org_id", "=", orgId)
		.where("app_id", "=", appId)
		.where("env_type_id", "=", envTypeId)
		.where("key", "=", key)
		.executeTakeFirst();
	if (!row) return { missing: true as const };
	return { missing: false as const, view: maskedSecret(row), stored: row.value };
}
