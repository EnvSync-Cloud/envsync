import { randomBytes } from "node:crypto";

import { sql } from "kysely";

import { DB } from "@/libs/db";
import { generateSignupOtpCode, hashOnboardSecret, secretsMatch } from "@/helpers/onboard-crypto";
import { consumeRateLimit } from "@/helpers/onboard-rate-limit";
import { onSignupOtp } from "@/libs/mail";

export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_RESEND_MS = 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_SEND_MESSAGE = "If that inbox can receive mail, a code is on the way.";
export const OTP_MIN_SEND_MS = 40;

const EMAIL_SENDS_PER_HOUR = 5;
const IP_SENDS_PER_HOUR = 10;

function sleep(ms: number) {
	return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * setTimeout can wake about 1ms early. Sleeping the remainder once can finish
 * short of the minimum, so keep sleeping until the clock passes the deadline.
 */
async function padMinimumDuration(startedAt: number, minimumMs: number) {
	const deadline = startedAt + minimumMs;
	while (Date.now() < deadline) {
		await sleep(Math.max(1, deadline - Date.now()));
	}
}

export type OtpVerifyResult = "ok" | "invalid" | "locked";

export class SignupOtpService {
	/** Hash a dummy code so skip paths spend the same work as a send. */
	public static burnDummyHash() {
		return hashOnboardSecret(generateSignupOtpCode());
	}

	public static async send(input: {
		sessionId: string;
		emailNormalized: string;
		ipHash: string;
	}): Promise<void> {
		const started = Date.now();
		try {
			this.burnDummyHash();

			const emailAllowed = await consumeRateLimit(
				`onboard:email:${hashOnboardSecret(input.emailNormalized)}`,
				EMAIL_SENDS_PER_HOUR,
				3600,
			);
			const ipAllowed = await consumeRateLimit(
				`onboard:ip-otp:${input.ipHash}`,
				IP_SENDS_PER_HOUR,
				3600,
			);
			if (!emailAllowed || !ipAllowed) {
				return;
			}

			const db = await DB.getInstance();
			const latest = await db
				.selectFrom("signup_otps")
				.select(["resend_after"])
				.where("session_id", "=", input.sessionId)
				.orderBy("created_at", "desc")
				.executeTakeFirst();
			if (latest && latest.resend_after > new Date()) {
				return;
			}

			const code = generateSignupOtpCode();
			const now = new Date();
			await db
				.insertInto("signup_otps")
				.values({
					id: `otp_${randomBytes(12).toString("hex")}`,
					session_id: input.sessionId,
					email_normalized: input.emailNormalized,
					code_hash: hashOnboardSecret(code),
					attempts: 0,
					max_attempts: OTP_MAX_ATTEMPTS,
					resend_after: new Date(now.getTime() + OTP_RESEND_MS),
					expires_at: new Date(now.getTime() + OTP_TTL_MS),
					consumed_at: null,
					created_at: now,
				})
				.execute();

			await onSignupOtp(input.emailNormalized, { code });
		} finally {
			await padMinimumDuration(started, OTP_MIN_SEND_MS);
		}
	}

	public static async verify(input: {
		sessionId: string;
		emailNormalized: string;
		code: string;
	}): Promise<OtpVerifyResult> {
		const code = input.code.trim();
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("signup_otps")
			.selectAll()
			.where("session_id", "=", input.sessionId)
			.where("email_normalized", "=", input.emailNormalized)
			.where("consumed_at", "is", null)
			.orderBy("created_at", "desc")
			.executeTakeFirst();

		if (!row) {
			this.burnDummyHash();
			return "invalid";
		}
		if (row.expires_at.getTime() <= Date.now()) {
			this.burnDummyHash();
			return "invalid";
		}
		if (row.attempts >= row.max_attempts) {
			this.burnDummyHash();
			return "locked";
		}

		const match = secretsMatch(code, row.code_hash);
		if (!match) {
			const updated = await db
				.updateTable("signup_otps")
				.set({ attempts: sql<number>`attempts + 1` })
				.where("id", "=", row.id)
				.where("consumed_at", "is", null)
				.where("attempts", "<", row.max_attempts)
				.returning(["attempts", "max_attempts"])
				.executeTakeFirst();
			if (!updated || updated.attempts >= updated.max_attempts) {
				return "locked";
			}
			return "invalid";
		}

		const consumed = await db
			.updateTable("signup_otps")
			.set({ consumed_at: new Date() })
			.where("id", "=", row.id)
			.where("consumed_at", "is", null)
			.where("attempts", "<", row.max_attempts)
			.executeTakeFirst();
		if (!consumed || Number(consumed.numUpdatedRows ?? 0n) === 0) {
			return "locked";
		}
		return "ok";
	}

	public static async purgeExpired(olderThanMs = 24 * 60 * 60 * 1000) {
		const db = await DB.getInstance();
		const cutoff = new Date(Date.now() - olderThanMs);
		await db.deleteFrom("signup_otps").where("expires_at", "<", cutoff).execute();
	}
}
