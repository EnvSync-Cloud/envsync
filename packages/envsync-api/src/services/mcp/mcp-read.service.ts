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
