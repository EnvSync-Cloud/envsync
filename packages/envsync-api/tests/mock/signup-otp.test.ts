import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { DB } from "@/libs/db";
import {
	decryptBootstrapSecret,
	encryptBootstrapSecret,
	generateSignupOtpCode,
	hashOnboardSecret,
	secretsMatch,
} from "@/helpers/onboard-crypto";
import { consumeRateLimit } from "@/helpers/onboard-rate-limit";
import { SignupOtpService, OTP_MAX_ATTEMPTS, OTP_MIN_SEND_MS } from "@/services/signup-otp.service";
import { EditionPolicyService } from "@/services/edition-policy.service";

import { cleanupDB } from "../helpers/db";
import { mailCalls } from "../helpers/setup";

async function insertSession(id = "ob_test") {
	const db = await DB.getInstance();
	const now = new Date();
	await db
		.insertInto("onboard_sessions")
		.values({
			id,
			poll_secret_hash: hashOnboardSecret("poll"),
			browser_nonce_hash: null,
			email: null,
			email_normalized: null,
			status: "pending_otp",
			user_code: "WDJB-MJHT",
			cli_device_code_hash: null,
			cli_client_id: "envsync-cli",
			cli_token_url: "http://localhost:8080/oauth/token",
			org_id: null,
			user_id: null,
			atrium_user_id: null,
			org_name: null,
			bootstrap_secret_blob: null,
			bootstrap_secret_expires_at: null,
			ip_hash: hashOnboardSecret("127.0.0.1"),
			user_agent: "test",
			expires_at: new Date(now.getTime() + 15 * 60 * 1000),
			completed_at: null,
			last_poll_at: null,
			created_at: now,
			updated_at: now,
		})
		.execute();
	return id;
}

beforeEach(async () => {
	await cleanupDB();
	mailCalls.length = 0;
	EditionPolicyService.setTestOverrides({ edition: "enterprise", deployment_mode: "hosted" });
});

afterEach(() => {
	EditionPolicyService.clearTestOverrides();
});

describe("signup OTP crypto", () => {
	test("hashes with pepper and matches constant-time", () => {
		const code = generateSignupOtpCode();
		expect(code).toMatch(/^\d{6}$/);
		const hash = hashOnboardSecret(code);
		expect(hash).toHaveLength(64);
		expect(hash).not.toContain(code);
		expect(secretsMatch(code, hash)).toBe(true);
		expect(secretsMatch("000000", hash)).toBe(false);
	});
});

describe("SignupOtpService", () => {
	test("stores a hash, not the code, and verifies once", async () => {
		const sessionId = await insertSession();
		await SignupOtpService.send({
			sessionId,
			emailNormalized: "ada@example.com",
			ipHash: hashOnboardSecret("127.0.0.1"),
		});

		const sent = mailCalls.find(call => call.fn === "onSignupOtp");
		expect(sent).toBeTruthy();
		const code = sent?.args[1]?.code as string;
		expect(code).toMatch(/^\d{6}$/);

		const db = await DB.getInstance();
		const row = await db.selectFrom("signup_otps").selectAll().executeTakeFirstOrThrow();
		expect(row.code_hash).not.toBe(code);
		expect(row.code_hash).toBe(hashOnboardSecret(code));

		expect(await SignupOtpService.verify({
			sessionId,
			emailNormalized: "ada@example.com",
			code,
		})).toBe("ok");
		expect(await SignupOtpService.verify({
			sessionId,
			emailNormalized: "ada@example.com",
			code,
		})).toBe("invalid");
	});

	test("rejects an expired OTP", async () => {
		const sessionId = await insertSession();
		const db = await DB.getInstance();
		const now = new Date();
		await db
			.insertInto("signup_otps")
			.values({
				id: "otp_expired",
				session_id: sessionId,
				email_normalized: "ada@example.com",
				code_hash: hashOnboardSecret("123456"),
				attempts: 0,
				max_attempts: OTP_MAX_ATTEMPTS,
				resend_after: now,
				expires_at: new Date(now.getTime() - 1000),
				consumed_at: null,
				created_at: now,
			})
			.execute();

		expect(await SignupOtpService.verify({
			sessionId,
			emailNormalized: "ada@example.com",
			code: "123456",
		})).toBe("invalid");
	});

	test("parallel wrong guesses cannot exceed max attempts", async () => {
		const sessionId = await insertSession("ob_parallel");
		const db = await DB.getInstance();
		const now = new Date();
		await db
			.insertInto("signup_otps")
			.values({
				id: "otp_parallel",
				session_id: sessionId,
				email_normalized: "ada@example.com",
				code_hash: hashOnboardSecret("123456"),
				attempts: 0,
				max_attempts: OTP_MAX_ATTEMPTS,
				resend_after: now,
				expires_at: new Date(now.getTime() + 10 * 60 * 1000),
				consumed_at: null,
				created_at: now,
			})
			.execute();

		const results = await Promise.all(
			Array.from({ length: 20 }, () =>
				SignupOtpService.verify({
					sessionId,
					emailNormalized: "ada@example.com",
					code: "000000",
				}),
			),
		);
		const row = await db.selectFrom("signup_otps").select(["attempts", "consumed_at"]).where("id", "=", "otp_parallel").executeTakeFirstOrThrow();
		expect(row.attempts).toBe(OTP_MAX_ATTEMPTS);
		expect(row.consumed_at).toBeNull();
		expect(results.every(result => result === "invalid" || result === "locked")).toBe(true);
		expect(results.filter(result => result === "invalid").length).toBeLessThan(OTP_MAX_ATTEMPTS);
		expect(await SignupOtpService.verify({
			sessionId,
			emailNormalized: "ada@example.com",
			code: "123456",
		})).toBe("locked");
	});

	test("locks after max attempts", async () => {
		const sessionId = await insertSession();
		const db = await DB.getInstance();
		const now = new Date();
		await db
			.insertInto("signup_otps")
			.values({
				id: "otp_lock",
				session_id: sessionId,
				email_normalized: "ada@example.com",
				code_hash: hashOnboardSecret("123456"),
				attempts: OTP_MAX_ATTEMPTS - 1,
				max_attempts: OTP_MAX_ATTEMPTS,
				resend_after: now,
				expires_at: new Date(now.getTime() + 10 * 60 * 1000),
				consumed_at: null,
				created_at: now,
			})
			.execute();

		expect(await SignupOtpService.verify({
			sessionId,
			emailNormalized: "ada@example.com",
			code: "000000",
		})).toBe("locked");
		expect(await SignupOtpService.verify({
			sessionId,
			emailNormalized: "ada@example.com",
			code: "123456",
		})).toBe("locked");
	});

	test("rate-limits OTP sends per email", async () => {
		for (let i = 0; i < 5; i++) {
			const sessionId = await insertSession(`ob_rate_${i}`);
			await SignupOtpService.send({
				sessionId,
				emailNormalized: "rate@example.com",
				ipHash: hashOnboardSecret(`ip-${i}`),
			});
		}
		const before = mailCalls.filter(call => call.fn === "onSignupOtp").length;
		expect(before).toBe(5);
		await SignupOtpService.send({
			sessionId: await insertSession("ob_rate_last"),
			emailNormalized: "rate@example.com",
			ipHash: hashOnboardSecret("ip-last"),
		});
		expect(mailCalls.filter(call => call.fn === "onSignupOtp").length).toBe(before);
	});

	test("pads send to a minimum duration", async () => {
		const sessionId = await insertSession("ob_time");
		const started = Date.now();
		await SignupOtpService.send({
			sessionId,
			emailNormalized: "time@example.com",
			ipHash: hashOnboardSecret("ip-time"),
		});
		expect(Date.now() - started).toBeGreaterThanOrEqual(OTP_MIN_SEND_MS);
	});

	test("encrypts bootstrap secrets round-trip", () => {
		const secret = "Aa1!bootstrap-secret";
		const blob = encryptBootstrapSecret(secret);
		expect(blob).not.toContain(secret);
		expect(decryptBootstrapSecret(blob)).toBe(secret);
	});

	test("honors resend cooldown", async () => {
		const sessionId = await insertSession("ob_cool");
		await SignupOtpService.send({
			sessionId,
			emailNormalized: "cool@example.com",
			ipHash: hashOnboardSecret("ip-cool"),
		});
		const first = mailCalls.filter(call => call.fn === "onSignupOtp").length;
		await SignupOtpService.send({
			sessionId,
			emailNormalized: "cool@example.com",
			ipHash: hashOnboardSecret("ip-cool"),
		});
		expect(mailCalls.filter(call => call.fn === "onSignupOtp").length).toBe(first);
	});
});

describe("onboard rate limit helper", () => {
	test("allows up to max then rejects", async () => {
		const key = `onboard:test:${Date.now()}`;
		expect(await consumeRateLimit(key, 2, 60)).toBe(true);
		expect(await consumeRateLimit(key, 2, 60)).toBe(true);
		expect(await consumeRateLimit(key, 2, 60)).toBe(false);
	});
});
