import { createHash, randomBytes, randomUUID } from "node:crypto";

import { DB } from "@/libs/db";
import type { StepUpSubjectKind } from "@/types/db";

const STEP_UP_PREFIX = "evs_";
const DEFAULT_TTL_MS = 5 * 60 * 1000;

export function hashStepUpToken(token: string) {
	return createHash("sha256").update(token).digest("hex");
}

export class StepUpService {
	public static async issue(input: {
		orgId: string;
		subjectKind: StepUpSubjectKind;
		subjectId: string;
		createdBy: string;
		ttlMs?: number;
	}) {
		const secret = randomBytes(32).toString("base64url");
		const token = `${STEP_UP_PREFIX}${secret}`;
		const expiresAt = new Date(Date.now() + (input.ttlMs ?? DEFAULT_TTL_MS));
		const db = await DB.getInstance();
		await db
			.insertInto("step_up_grant")
			.values({
				id: randomUUID(),
				org_id: input.orgId,
				token_hash: hashStepUpToken(token),
				subject_kind: input.subjectKind,
				subject_id: input.subjectId,
				expires_at: expiresAt,
				created_by: input.createdBy,
				created_at: new Date(),
			})
			.execute();
		return { token, expires_at: expiresAt.toISOString() };
	}

	public static async verify(input: {
		orgId: string;
		subjectKind: StepUpSubjectKind;
		subjectId: string;
		token: string | undefined;
		now?: Date;
	}): Promise<boolean> {
		const token = input.token?.trim() ?? "";
		if (!token.startsWith(STEP_UP_PREFIX)) return false;
		const now = input.now ?? new Date();
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("step_up_grant")
			.select(["id", "expires_at"])
			.where("token_hash", "=", hashStepUpToken(token))
			.where("org_id", "=", input.orgId)
			.where("subject_kind", "=", input.subjectKind)
			.where("subject_id", "=", input.subjectId)
			.executeTakeFirst();
		return Boolean(row && row.expires_at.getTime() > now.getTime());
	}
}
