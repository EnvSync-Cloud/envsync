import { smartEncrypt } from "@/helpers/key-store";
import { DB } from "@/libs/db";
import { ConflictError, NotFoundError } from "@/libs/errors";
import { AppService } from "@/services/app.service";
import { SecretService } from "@/services/secret.service";
import { SecretStorePiTService } from "@/services/secret_store_pit.service";

export type ApplyResult =
	| { ok: true; id: string; status: "approved" }
	| { ok: false; status: 400 | 404 | 409 | 422; error: string; code: string };

/** Applies one MCP change into the product vault. Not called from the MCP tool handlers. */
export async function applyMcpChange(input: {
	id: string;
	orgId: string;
	reviewerUserId: string;
	value?: string;
}): Promise<ApplyResult> {
	const db = await DB.getInstance();
	const row = await db
		.selectFrom("mcp_change_request")
		.selectAll()
		.where("id", "=", input.id)
		.where("org_id", "=", input.orgId)
		.executeTakeFirst();
	if (!row) {
		return { ok: false, status: 404, error: "Change request was not found", code: "MCP_CHANGE_NOT_FOUND" };
	}
	if (row.status === "approved") {
		return { ok: true, id: row.id, status: "approved" };
	}

	const supplied = typeof input.value === "string" ? input.value : "";
	const value = supplied.length > 0 ? supplied : row.proposed_value;
	if (value.length === 0) {
		return {
			ok: false,
			status: 422,
			error: "A secret value is required to apply this change.",
			code: "MCP_SECRET_VALUE_REQUIRED",
		};
	}
	if (!input.reviewerUserId) {
		return { ok: false, status: 400, error: "A reviewer is required.", code: "MCP_REVIEWER_REQUIRED" };
	}

	let encryptedValue: string;
	const operation = row.operation === "UPDATE" ? ("UPDATE" as const) : ("CREATE" as const);
	try {
		const app = await AppService.getApp({ id: row.app_id });
		encryptedValue = smartEncrypt(value, await AppService.ensureEncryptionKey(app));
		const payload = {
			key: row.key,
			value: encryptedValue,
			app_id: row.app_id,
			org_id: row.org_id,
			env_type_id: row.env_type_id,
			user_id: input.reviewerUserId,
		};
		if (operation === "UPDATE") {
			try {
				await SecretService.updateSecret(payload, { allowProtected: true });
			} catch (error) {
				if (!(error instanceof ConflictError) && !(error instanceof NotFoundError)) throw error;
				await SecretService.createSecret(payload, { allowProtected: true });
			}
		} else {
			try {
				await SecretService.createSecret(payload, { allowProtected: true });
			} catch (error) {
				if (!(error instanceof ConflictError) && !(error instanceof NotFoundError)) throw error;
				await SecretService.updateSecret(payload, { allowProtected: true });
			}
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : "Product vault write failed.";
		return { ok: false, status: 422, error: message, code: "MCP_SECRET_STORE_FAILED" };
	}

	await SecretStorePiTService.createSecretStorePiT({
		org_id: row.org_id,
		app_id: row.app_id,
		env_type_id: row.env_type_id,
		change_request_message: `MCP ${operation} ${row.key}`,
		user_id: input.reviewerUserId,
		envs: [{ key: row.key, value: encryptedValue, operation }],
	});

	const now = new Date();
	const updated = await db
		.updateTable("mcp_change_request")
		.set({ status: "approved", applied_at: now, updated_at: now })
		.where("id", "=", row.id)
		.where("org_id", "=", input.orgId)
		.where("status", "=", "pending")
		.executeTakeFirst();
	if (Number(updated.numUpdatedRows ?? 0) === 0) {
		const latest = await db
			.selectFrom("mcp_change_request")
			.select(["id", "status"])
			.where("id", "=", row.id)
			.where("org_id", "=", input.orgId)
			.executeTakeFirst();
		if (latest?.status === "approved") {
			return { ok: true, id: latest.id, status: "approved" };
		}
		return { ok: false, status: 409, error: "Change request could not be applied.", code: "MCP_CHANGE_CONFLICT" };
	}
	return { ok: true, id: row.id, status: "approved" };
}
