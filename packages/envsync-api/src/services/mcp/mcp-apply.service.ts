import { randomUUID } from "node:crypto";

import { DB } from "@/libs/db";

export type ApplyResult =
	| { ok: true; id: string; status: "approved" }
	| { ok: false; status: 404 | 409; error: string; code: string };

/** Applies one approved change request. Not called from the MCP tool handlers. */
export async function applyMcpChange(input: { id: string; orgId: string }): Promise<ApplyResult> {
	const db = await DB.getInstance();
	return db.transaction().execute(async trx => {
		const row = await trx
			.selectFrom("mcp_change_request")
			.selectAll()
			.where("id", "=", input.id)
			.where("org_id", "=", input.orgId)
			.forUpdate()
			.executeTakeFirst();
		if (!row) {
			return { ok: false, status: 404, error: "Change request was not found", code: "MCP_CHANGE_NOT_FOUND" };
		}
		if (row.status === "approved") {
			return { ok: true, id: row.id, status: "approved" };
		}

		const now = new Date();
		if (row.proposed_value.length === 0) {
			await trx
				.updateTable("mcp_change_request")
				.set({ status: "approved", applied_at: now, updated_at: now })
				.where("id", "=", row.id)
				.execute();
			return { ok: true, id: row.id, status: "approved" };
		}

		const existing = await trx
			.selectFrom("mcp_secret")
			.select(["id"])
			.where("org_id", "=", row.org_id)
			.where("app_id", "=", row.app_id)
			.where("env_type_id", "=", row.env_type_id)
			.where("key", "=", row.key)
			.executeTakeFirst();
		if (existing) {
			await trx
				.updateTable("mcp_secret")
				.set({ value: row.proposed_value, updated_at: now })
				.where("id", "=", existing.id)
				.execute();
		} else {
			await trx
				.insertInto("mcp_secret")
				.values({
					id: randomUUID(),
					org_id: row.org_id,
					app_id: row.app_id,
					env_type_id: row.env_type_id,
					key: row.key,
					value: row.proposed_value,
					created_at: now,
					updated_at: now,
				})
				.execute();
		}
		await trx
			.updateTable("mcp_change_request")
			.set({ status: "approved", applied_at: now, updated_at: now })
			.where("id", "=", row.id)
			.execute();
		return { ok: true, id: row.id, status: "approved" };
	});
}
