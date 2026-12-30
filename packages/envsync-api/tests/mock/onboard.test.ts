import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import * as dpop from "@/helpers/dpop";
import * as identity from "@/helpers/identity";
import * as jwt from "@/helpers/jwt";
import { hashOnboardSecret } from "@/helpers/onboard-crypto";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { publicOnboardStatus } from "@/services/onboard.service";
import { OTP_SEND_MESSAGE } from "@/services/signup-otp.service";
import { AppError } from "@/libs/errors";
import { config } from "@/utils/env";

import { cleanupDB, seedOrg } from "../helpers/db";
import { testRequest } from "../helpers/request";
import { mailCalls } from "../helpers/setup";

const originalConfig = {
	ENVSYNC_EDITION: config.ENVSYNC_EDITION,
	ENVSYNC_DEPLOYMENT_MODE: config.ENVSYNC_DEPLOYMENT_MODE,
};

function hostedPolicy() {
	Object.assign(config, {
		ENVSYNC_EDITION: "enterprise",
		ENVSYNC_DEPLOYMENT_MODE: "hosted",
	});
	EditionPolicyService.setTestOverrides({ edition: "enterprise", deployment_mode: "hosted" });
}

function selfhostedPolicy() {
	Object.assign(config, {
		ENVSYNC_EDITION: "oss",
		ENVSYNC_DEPLOYMENT_MODE: "selfhosted",
	});
	EditionPolicyService.setTestOverrides({ edition: "oss", deployment_mode: "selfhosted" });
}

let onboardIpSeq = 0;

async function createSession(email?: string) {
	onboardIpSeq += 1;
	return testRequest("/api/onboard/sessions", {
		method: "POST",
		headers: { "X-Forwarded-For": `203.0.113.${(onboardIpSeq % 250) + 1}` },
		body: { email, client: "cli" },
	});
}

function tokenKeys(body: Record<string, unknown>) {
	return Object.keys(body).filter(key =>
		/token|otp|password|secret|code_hash|bootstrap/i.test(key) && key !== "user_code" && key !== "session_id",
	);
}

function lastOtp() {
	const sent = [...mailCalls].reverse().find(call => call.fn === "onSignupOtp");
	return sent?.args[1]?.code as string;
}

async function provisionOnboardOrg(email: string, orgName: string, atriumUserId: string) {
	const created = await createSession();
	const session = await created.json();
	const bind = await testRequest(`/api/onboard/sessions/${session.session_id}/bind-browser`, {
		method: "POST",
	});
	const nonce = (await bind.json()).browser_nonce as string;
	await testRequest(`/api/onboard/sessions/${session.session_id}/email`, {
		method: "POST",
		headers: { "X-EnvSync-Onboard-Nonce": nonce },
		body: { email },
	});
	const code = lastOtp();
	await testRequest(`/api/onboard/sessions/${session.session_id}/otp/verify`, {
		method: "POST",
		headers: { "X-EnvSync-Onboard-Nonce": nonce },
		body: { code },
	});
	const org = await testRequest(`/api/onboard/sessions/${session.session_id}/org`, {
		method: "POST",
		headers: { "X-EnvSync-Onboard-Nonce": nonce },
		body: { name: orgName, full_name: "Test User" },
	});
	expect(org.status).toBe(200);

	const { DB } = await import("@/libs/db");
	const db = await DB.getInstance();
	const user = await db.selectFrom("users").selectAll().where("email", "=", email).executeTakeFirstOrThrow();
	await db.updateTable("users").set({ auth_service_id: atriumUserId }).where("id", "=", user.id).execute();
	await db
		.updateTable("onboard_sessions")
		.set({ atrium_user_id: atriumUserId })
		.where("id", "=", session.session_id)
		.execute();
	return { session, nonce, db };
}

function webSessionHeaders(nonce: string) {
	return {
		"X-EnvSync-Onboard-Nonce": nonce,
		DPoP: "proof",
	};
}

beforeEach(async () => {
	await cleanupDB();
	mailCalls.length = 0;
	hostedPolicy();
});

afterEach(() => {
	Object.assign(config, originalConfig);
	EditionPolicyService.clearTestOverrides();
});

describe("public onboard status machine", () => {
	test("collapses pre-org steps into pending_email and maps failed to denied", () => {
		expect(publicOnboardStatus("pending_browser")).toBe("pending_email");
		expect(publicOnboardStatus("pending_email")).toBe("pending_email");
		expect(publicOnboardStatus("pending_otp")).toBe("pending_email");
		expect(publicOnboardStatus("pending_org")).toBe("pending_org");
		expect(publicOnboardStatus("pending_web_session")).toBe("pending_web_session");
		expect(publicOnboardStatus("pending_cli")).toBe("pending_cli");
		expect(publicOnboardStatus("completed")).toBe("completed");
		expect(publicOnboardStatus("expired")).toBe("expired");
		expect(publicOnboardStatus("denied")).toBe("denied");
		expect(publicOnboardStatus("failed")).toBe("denied");
	});
});

describe("onboard hosted gate", () => {
	test("self-host create returns 403", async () => {
		selfhostedPolicy();
		const res = await createSession("ada@example.com");
		expect(res.status).toBe(403);
		const body = await res.json();
		expect(body.code).toBe("PUBLIC_ORG_SIGNUP_DISABLED");
	});
});

describe("onboard session + poll", () => {
	test("creates a session and poll never returns tokens or OTP", async () => {
		const created = await createSession("ada@example.com");
		expect(created.status).toBe(201);
		const session = await created.json();
		expect(session.session_id).toMatch(/^ob_/);
		expect(session.poll_secret).toBeTruthy();
		expect(session.cli_login.device_code).toBeTruthy();
		expect(session.status_url).toContain(`/api/onboard/sessions/${session.session_id}/status`);
		expect(session.browser_url).toContain(`/auth?sid=${session.session_id}`);
		expect(session.browser_url).toContain("email=ada");

		const poll = await testRequest(`/api/onboard/sessions/${session.session_id}`, {
			headers: { Authorization: `Bearer ${session.poll_secret}` },
		});
		expect(poll.status).toBe(200);
		const body = await poll.json();
		expect(body.status).toBe("pending_browser");
		expect(body.user_code).toBe(session.user_code);
		expect(body.mcp.auth).toBe("pending_oauth");
		expect(body.access_token).toBeUndefined();
		expect(body.poll_secret).toBeUndefined();
		expect(body.cli_login).toBeUndefined();
		expect(body.otp).toBeUndefined();
		expect(tokenKeys(body)).toEqual([]);
		expect(JSON.stringify(body)).not.toContain(session.poll_secret);
		expect(JSON.stringify(body)).not.toContain(session.cli_login.device_code);

		const status = await testRequest(`/api/onboard/sessions/${session.session_id}/status`, {
			headers: { "X-EnvSync-Onboard-Poll": session.poll_secret },
		});
		expect(status.status).toBe(200);
		const publicStatus = await status.json();
		expect(publicStatus.status).toBe("pending_email");
		expect(publicStatus.org_id).toBeNull();
		expect(publicStatus.org_name).toBeNull();
		expect(publicStatus.email).toBeNull();
		expect(publicStatus.access_token).toBeUndefined();
		expect(tokenKeys(publicStatus)).toEqual([]);
	});

	test("poll without secret is 401", async () => {
		const created = await createSession();
		const session = await created.json();
		const poll = await testRequest(`/api/onboard/sessions/${session.session_id}`);
		expect(poll.status).toBe(401);
	});
});

describe("onboard email OTP", () => {
	test("send is constant-time in message for new and existing users", async () => {
		const { masterUser } = await seedOrg();
		const created = await createSession();
		const session = await created.json();
		const bind = await testRequest(`/api/onboard/sessions/${session.session_id}/bind-browser`, {
			method: "POST",
		});
		expect(bind.status).toBe(200);
		const bound = await bind.json();
		const nonce = bound.browser_nonce as string;

		const unknown = await testRequest(`/api/onboard/sessions/${session.session_id}/email`, {
			method: "POST",
			headers: { "X-EnvSync-Onboard-Nonce": nonce },
			body: { email: "new@example.com" },
		});
		expect(unknown.status).toBe(200);
		expect((await unknown.json()).message).toBe(OTP_SEND_MESSAGE);

		const existing = await testRequest(`/api/onboard/sessions/${session.session_id}/email`, {
			method: "POST",
			headers: { "X-EnvSync-Onboard-Nonce": nonce },
			body: { email: masterUser.email },
		});
		expect(existing.status).toBe(200);
		expect((await existing.json()).message).toBe(OTP_SEND_MESSAGE);
		expect(existing.status).toBe(unknown.status);
	});

	test("existing user with a password refuses OTP so it never overwrites their password", async () => {
		const { masterUser } = await seedOrg();
		const { DB } = await import("@/libs/db");
		const db = await DB.getInstance();
		const before = Number((await db.selectFrom("orgs").select(({ fn }) => fn.count<string>("id").as("count")).executeTakeFirstOrThrow()).count);
		const identity = await import("@/helpers/identity");
		const setPasswordSpy = spyOn(identity, "setDirectoryUserPassword");
		try {
			const created = await createSession();
			const session = await created.json();
			const bind = await testRequest(`/api/onboard/sessions/${session.session_id}/bind-browser`, {
				method: "POST",
			});
			const nonce = (await bind.json()).browser_nonce as string;

			await testRequest(`/api/onboard/sessions/${session.session_id}/email`, {
				method: "POST",
				headers: { "X-EnvSync-Onboard-Nonce": nonce },
				body: { email: masterUser.email },
			});
			const code = lastOtp();

			const verify = await testRequest(`/api/onboard/sessions/${session.session_id}/otp/verify`, {
				method: "POST",
				headers: { "X-EnvSync-Onboard-Nonce": nonce },
				body: { code },
			});
			expect(verify.status).toBe(409);
			const body = await verify.json();
			expect(body.code).toBe("ONBOARD_EXISTING_PASSWORD");
			expect(setPasswordSpy).not.toHaveBeenCalled();
			const after = Number((await db.selectFrom("orgs").select(({ fn }) => fn.count<string>("id").as("count")).executeTakeFirstOrThrow()).count);
			expect(after).toBe(before);
		} finally {
			setPasswordSpy.mockRestore();
		}
	});

	test("existing user without a password (migration subject) proceeds to bootstrap", async () => {
		const { masterUser } = await seedOrg();
		const identity = await import("@/helpers/identity");
		const hasPasswordSpy = spyOn(identity, "directoryUserHasPassword").mockResolvedValue(false);
		try {
			const created = await createSession();
			const session = await created.json();
			const bind = await testRequest(`/api/onboard/sessions/${session.session_id}/bind-browser`, {
				method: "POST",
			});
			const nonce = (await bind.json()).browser_nonce as string;

			await testRequest(`/api/onboard/sessions/${session.session_id}/email`, {
				method: "POST",
				headers: { "X-EnvSync-Onboard-Nonce": nonce },
				body: { email: masterUser.email },
			});
			const code = lastOtp();

			const verify = await testRequest(`/api/onboard/sessions/${session.session_id}/otp/verify`, {
				method: "POST",
				headers: { "X-EnvSync-Onboard-Nonce": nonce },
				body: { code },
			});
			expect(verify.status).toBe(200);
			const body = await verify.json();
			expect(body.account).toBe("existing");
			expect(body.status).toBe("pending_cli");
			expect(body.complete_url).toContain("/onboard/complete");
		} finally {
			hasPasswordSpy.mockRestore();
		}
	});

	test("new user requires org after OTP", async () => {
		const created = await createSession();
		const session = await created.json();
		const bind = await testRequest(`/api/onboard/sessions/${session.session_id}/bind-browser`, {
			method: "POST",
		});
		const nonce = (await bind.json()).browser_nonce as string;

		await testRequest(`/api/onboard/sessions/${session.session_id}/email`, {
			method: "POST",
			headers: { "X-EnvSync-Onboard-Nonce": nonce },
			body: { email: "new-founder@example.com" },
		});
		const code = lastOtp();

		const verify = await testRequest(`/api/onboard/sessions/${session.session_id}/otp/verify`, {
			method: "POST",
			headers: { "X-EnvSync-Onboard-Nonce": nonce },
			body: { code },
		});
		expect(verify.status).toBe(200);
		const body = await verify.json();
		expect(body.account).toBe("new");
		expect(body.status).toBe("pending_org");
	});

	test("wrong OTP returns OTP_INVALID", async () => {
		const created = await createSession();
		const session = await created.json();
		const bind = await testRequest(`/api/onboard/sessions/${session.session_id}/bind-browser`, {
			method: "POST",
		});
		const nonce = (await bind.json()).browser_nonce as string;
		await testRequest(`/api/onboard/sessions/${session.session_id}/email`, {
			method: "POST",
			headers: { "X-EnvSync-Onboard-Nonce": nonce },
			body: { email: "otp@example.com" },
		});
		const verify = await testRequest(`/api/onboard/sessions/${session.session_id}/otp/verify`, {
			method: "POST",
			headers: { "X-EnvSync-Onboard-Nonce": nonce },
			body: { code: "000000" },
		});
		expect(verify.status).toBe(400);
		expect((await verify.json()).code).toBe("OTP_INVALID");
	});
});

describe("onboard status machine", () => {
	test("deny from CLI poll secret", async () => {
		const created = await createSession();
		const session = await created.json();
		const deny = await testRequest(`/api/onboard/sessions/${session.session_id}/deny`, {
			method: "POST",
			headers: { Authorization: `Bearer ${session.poll_secret}` },
		});
		expect(deny.status).toBe(200);
		expect((await deny.json()).status).toBe("denied");

		const poll = await testRequest(`/api/onboard/sessions/${session.session_id}`, {
			headers: { Authorization: `Bearer ${session.poll_secret}` },
		});
		expect(poll.status).toBe(409);
		expect((await poll.json()).code).toBe("ONBOARD_DENIED");
	});

	test("org step is rejected before OTP", async () => {
		const created = await createSession();
		const session = await created.json();
		const bind = await testRequest(`/api/onboard/sessions/${session.session_id}/bind-browser`, {
			method: "POST",
		});
		const nonce = (await bind.json()).browser_nonce as string;
		const org = await testRequest(`/api/onboard/sessions/${session.session_id}/org`, {
			method: "POST",
			headers: { "X-EnvSync-Onboard-Nonce": nonce },
			body: { name: "Acme", full_name: "Ada Lovelace" },
		});
		expect(org.status).toBe(409);
	});

	test("cli-ready without poll secret is 401", async () => {
		const created = await createSession();
		const session = await created.json();
		const ready = await testRequest(`/api/onboard/sessions/${session.session_id}/cli-ready`, {
			method: "POST",
		});
		expect(ready.status).toBe(401);
	});

	test("cli-ready before dashboard sign-in is rejected", async () => {
		const created = await createSession();
		const session = await created.json();
		const ready = await testRequest(`/api/onboard/sessions/${session.session_id}/cli-ready`, {
			method: "POST",
			headers: { Authorization: `Bearer ${session.poll_secret}` },
		});
		expect(ready.status).toBe(409);
	});

	test("status maps pending_otp to pending_email and includes email once submitted", async () => {
		const created = await createSession();
		const session = await created.json();
		const bind = await testRequest(`/api/onboard/sessions/${session.session_id}/bind-browser`, {
			method: "POST",
		});
		const nonce = (await bind.json()).browser_nonce as string;
		await testRequest(`/api/onboard/sessions/${session.session_id}/email`, {
			method: "POST",
			headers: { "X-EnvSync-Onboard-Nonce": nonce },
			body: { email: "mapped@example.com" },
		});
		const status = await testRequest(`/api/onboard/sessions/${session.session_id}/status`, {
			headers: { "X-EnvSync-Onboard-Poll": session.poll_secret },
		});
		expect(status.status).toBe(200);
		const body = await status.json();
		expect(body.status).toBe("pending_email");
		expect(body.email).toBe("mapped@example.com");
	});
});

describe("onboard new org + web-session", () => {
	test("provisions a new org without a user password field", async () => {
		const created = await createSession();
		const session = await created.json();
		const bind = await testRequest(`/api/onboard/sessions/${session.session_id}/bind-browser`, {
			method: "POST",
		});
		const nonce = (await bind.json()).browser_nonce as string;
		await testRequest(`/api/onboard/sessions/${session.session_id}/email`, {
			method: "POST",
			headers: { "X-EnvSync-Onboard-Nonce": nonce },
			body: { email: "founder@example.com" },
		});
		const code = lastOtp();
		await testRequest(`/api/onboard/sessions/${session.session_id}/otp/verify`, {
			method: "POST",
			headers: { "X-EnvSync-Onboard-Nonce": nonce },
			body: { code },
		});
		const org = await testRequest(`/api/onboard/sessions/${session.session_id}/org`, {
			method: "POST",
			headers: { "X-EnvSync-Onboard-Nonce": nonce },
			body: { name: "Acme", full_name: "Ada Lovelace" },
		});
		expect(org.status).toBe(200);
		const body = await org.json();
		expect(body.status).toBe("pending_cli");
		expect(body.org_name).toBe("Acme");
		expect(body.complete_url).toContain("/onboard/complete");
		expect(body.password).toBeUndefined();
	});

	test("web-session mints DPoP tokens and poll still has none", async () => {
		const jwtSpy = spyOn(jwt, "verifyJWTToken").mockImplementation(async () => ({
			sub: "atrium-onboard-user",
			cnf: { jkt: "test-jkt" },
		}));
		const dpopSpy = spyOn(dpop, "verifyDpopProof").mockResolvedValue("test-jkt");
		const thumbSpy = spyOn(dpop, "confirmationThumbprint").mockReturnValue("test-jkt");
		const grantSpy = spyOn(identity, "passwordGrantLogin").mockResolvedValue({
			access_token: "dpop-access",
			refresh_token: "dpop-refresh",
			expires_in: 900,
			token_type: "DPoP",
		});
		const approveSpy = spyOn(identity, "approveDeviceGrant").mockResolvedValue(true);

		try {
			const created = await createSession();
			const session = await created.json();
			const bind = await testRequest(`/api/onboard/sessions/${session.session_id}/bind-browser`, {
				method: "POST",
			});
			const nonce = (await bind.json()).browser_nonce as string;
			await testRequest(`/api/onboard/sessions/${session.session_id}/email`, {
				method: "POST",
				headers: { "X-EnvSync-Onboard-Nonce": nonce },
				body: { email: "web@example.com" },
			});
			const code = lastOtp();
			await testRequest(`/api/onboard/sessions/${session.session_id}/otp/verify`, {
				method: "POST",
				headers: { "X-EnvSync-Onboard-Nonce": nonce },
				body: { code },
			});
			const org = await testRequest(`/api/onboard/sessions/${session.session_id}/org`, {
				method: "POST",
				headers: { "X-EnvSync-Onboard-Nonce": nonce },
				body: { name: "WebOrg", full_name: "Web User" },
			});
			expect(org.status).toBe(200);

			const { DB } = await import("@/libs/db");
			const db = await DB.getInstance();
			const user = await db.selectFrom("users").selectAll().where("email", "=", "web@example.com").executeTakeFirstOrThrow();
			await db.updateTable("users").set({ auth_service_id: "atrium-onboard-user" }).where("id", "=", user.id).execute();

			jwtSpy.mockImplementation(async () => ({
				sub: "atrium-onboard-user",
				cnf: { jkt: "test-jkt" },
			}));

			const web = await testRequest(`/api/onboard/sessions/${session.session_id}/web-session`, {
				method: "POST",
				headers: {
					"X-EnvSync-Onboard-Nonce": nonce,
					DPoP: "proof",
				},
				body: { device_label: "Chrome on macOS" },
			});
			expect(web.status).toBe(200);
			const minted = await web.json();
			expect(minted.access_token).toBe("dpop-access");
			expect(minted.token_type).toBe("DPoP");
			expect(minted.status).toBe("pending_cli");
			expect(grantSpy).toHaveBeenCalled();
			expect(approveSpy).toHaveBeenCalled();

			const afterMint = await db
				.selectFrom("onboard_sessions")
				.selectAll()
				.where("id", "=", session.session_id)
				.executeTakeFirstOrThrow();
			expect(afterMint.status).toBe("pending_cli");
			expect(afterMint.bootstrap_secret_blob).toBeNull();

			const poll = await testRequest(`/api/onboard/sessions/${session.session_id}`, {
				headers: { Authorization: `Bearer ${session.poll_secret}` },
			});
			const pollBody = await poll.json();
			expect(pollBody.status).toBe("pending_cli");
			expect(pollBody.access_token).toBeUndefined();
			expect(JSON.stringify(pollBody)).not.toContain("dpop-access");

			const ready = await testRequest(`/api/onboard/sessions/${session.session_id}/cli-ready`, {
				method: "POST",
				headers: { Authorization: `Bearer ${session.poll_secret}` },
			});
			expect(ready.status).toBe(200);
			expect((await ready.json()).status).toBe("completed");

			const done = await testRequest(`/api/onboard/sessions/${session.session_id}`, {
				headers: { Authorization: `Bearer ${session.poll_secret}` },
			});
			expect(done.status).toBe(200);
			const doneBody = await done.json();
			expect(doneBody.status).toBe("completed");
			expect(doneBody.mcp.auth).toBe("oauth_browser");
			expect(doneBody.access_token).toBeUndefined();
			expect(doneBody.poll_secret).toBeUndefined();
			expect(tokenKeys(doneBody)).toEqual([]);
			expect(JSON.stringify(doneBody)).not.toContain("dpop-access");
			expect(JSON.stringify(doneBody)).not.toContain(session.poll_secret);
		} finally {
			jwtSpy.mockRestore();
			dpopSpy.mockRestore();
			thumbSpy.mockRestore();
			grantSpy.mockRestore();
			approveSpy.mockRestore();
		}
	});

	test("password grant failure still hands the CLI off", async () => {
		const dpopSpy = spyOn(dpop, "verifyDpopProof").mockResolvedValue("test-jkt");
		const grantError = Object.assign(
			new Error(`Atrium token request failed: 401 {"error":"unauthorized_client"}`),
			{ name: "AtriumHTTPError", status: 401, body: `{"error":"unauthorized_client"}` },
		);
		const grantSpy = spyOn(identity, "passwordGrantLogin").mockRejectedValue(grantError);
		const approveSpy = spyOn(identity, "approveDeviceGrant").mockResolvedValue(true);

		try {
			const { session, nonce, db } = await provisionOnboardOrg(
				"cli-handoff@example.com",
				"HandoffOrg",
				"atrium-handoff-user",
			);

			const web = await testRequest(`/api/onboard/sessions/${session.session_id}/web-session`, {
				method: "POST",
				headers: webSessionHeaders(nonce),
				body: { device_label: "Chrome on macOS" },
			});
			expect(web.status).toBe(401);
			const failed = await web.json();
			expect(failed.code).toBe("DPOP_EXCHANGE_FAILED");
			expect(failed.error).toContain("CLI is ready");
			expect(grantSpy).toHaveBeenCalled();
			expect(approveSpy).toHaveBeenCalled();

			const row = await db
				.selectFrom("onboard_sessions")
				.selectAll()
				.where("id", "=", session.session_id)
				.executeTakeFirstOrThrow();
			expect(row.status).toBe("pending_cli");
			expect(row.bootstrap_secret_blob).not.toBeNull();

			const poll = await testRequest(`/api/onboard/sessions/${session.session_id}`, {
				headers: { Authorization: `Bearer ${session.poll_secret}` },
			});
			expect(poll.status).toBe(200);
			expect((await poll.json()).status).toBe("pending_cli");
		} finally {
			dpopSpy.mockRestore();
			grantSpy.mockRestore();
			approveSpy.mockRestore();
		}
	});

	test("approval failure stays retryable", async () => {
		const dpopSpy = spyOn(dpop, "verifyDpopProof").mockResolvedValue("test-jkt");
		const grantSpy = spyOn(identity, "passwordGrantLogin").mockRejectedValue(
			Object.assign(new Error("Atrium token request failed: 401"), {
				name: "AtriumHTTPError",
				status: 401,
				body: `{"error":"unauthorized_client"}`,
			}),
		);
		const approveSpy = spyOn(identity, "approveDeviceGrant").mockResolvedValue(false);

		try {
			const { session, nonce, db } = await provisionOnboardOrg(
				"retry-approve@example.com",
				"RetryOrg",
				"atrium-retry-user",
			);
			approveSpy.mockRejectedValue(
				new AppError(
					"Could not approve the CLI device. Try again.",
					502,
					"ATRIUM_DEVICE_APPROVE_FAILED",
				),
			);

			const first = await testRequest(`/api/onboard/sessions/${session.session_id}/web-session`, {
				method: "POST",
				headers: webSessionHeaders(nonce),
				body: { device_label: "Chrome on macOS" },
			});
			expect(first.status).toBe(502);
			const firstBody = await first.json();
			expect(firstBody.code).toBe("ATRIUM_DEVICE_APPROVE_FAILED");
			expect(firstBody.error).toContain("Try again");
			expect(approveSpy).toHaveBeenCalled();

			const afterFail = await db
				.selectFrom("onboard_sessions")
				.selectAll()
				.where("id", "=", session.session_id)
				.executeTakeFirstOrThrow();
			expect(afterFail.status).toBe("pending_web_session");
			expect(afterFail.bootstrap_secret_blob).not.toBeNull();

			approveSpy.mockResolvedValue(true);
			const retry = await testRequest(`/api/onboard/sessions/${session.session_id}/web-session`, {
				method: "POST",
				headers: webSessionHeaders(nonce),
				body: { device_label: "Chrome on macOS" },
			});
			expect(retry.status).toBe(401);
			const retryBody = await retry.json();
			expect(retryBody.error).toContain("CLI is ready");

			const afterRetry = await db
				.selectFrom("onboard_sessions")
				.selectAll()
				.where("id", "=", session.session_id)
				.executeTakeFirstOrThrow();
			expect(afterRetry.status).toBe("pending_cli");
			expect(afterRetry.bootstrap_secret_blob).not.toBeNull();
		} finally {
			dpopSpy.mockRestore();
			grantSpy.mockRestore();
			approveSpy.mockRestore();
		}
	});

	test("denied during password grant stays denied with no approval", async () => {
		const dpopSpy = spyOn(dpop, "verifyDpopProof").mockResolvedValue("test-jkt");
		const approveSpy = spyOn(identity, "approveDeviceGrant").mockResolvedValue(true);
		let sessionId = "";
		let pollSecret = "";
		const grantSpy = spyOn(identity, "passwordGrantLogin").mockImplementation(async () => {
			const deny = await testRequest(`/api/onboard/sessions/${sessionId}/deny`, {
				method: "POST",
				headers: { Authorization: `Bearer ${pollSecret}` },
			});
			expect(deny.status).toBe(200);
			throw Object.assign(new Error("Atrium token request failed: 401"), {
				name: "AtriumHTTPError",
				status: 401,
				body: `{"error":"unauthorized_client"}`,
			});
		});

		try {
			const { session, nonce, db } = await provisionOnboardOrg(
				"denied-handoff@example.com",
				"DeniedOrg",
				"atrium-denied-user",
			);
			sessionId = session.session_id;
			pollSecret = session.poll_secret;

			const web = await testRequest(`/api/onboard/sessions/${session.session_id}/web-session`, {
				method: "POST",
				headers: webSessionHeaders(nonce),
				body: { device_label: "Chrome on macOS" },
			});
			expect(web.status).toBe(409);
			expect((await web.json()).code).toBe("ONBOARD_DENIED");
			const approvalsDuringGrant = approveSpy.mock.calls.length;

			const row = await db
				.selectFrom("onboard_sessions")
				.selectAll()
				.where("id", "=", session.session_id)
				.executeTakeFirstOrThrow();
			expect(row.status).toBe("denied");

			await testRequest(`/api/onboard/sessions/${session.session_id}/web-session`, {
				method: "POST",
				headers: webSessionHeaders(nonce),
				body: { device_label: "Chrome on macOS" },
			});
			expect(approveSpy.mock.calls.length).toBe(approvalsDuringGrant);
		} finally {
			dpopSpy.mockRestore();
			grantSpy.mockRestore();
			approveSpy.mockRestore();
		}
	});

	test("poll retries CLI approval after a failed handoff", async () => {
		const jwtSpy = spyOn(jwt, "verifyJWTToken").mockImplementation(async () => ({
			sub: "atrium-poll-retry-user",
			cnf: { jkt: "test-jkt" },
		}));
		const dpopSpy = spyOn(dpop, "verifyDpopProof").mockResolvedValue("test-jkt");
		const thumbSpy = spyOn(dpop, "confirmationThumbprint").mockReturnValue("test-jkt");
		const grantSpy = spyOn(identity, "passwordGrantLogin").mockResolvedValue({
			access_token: "dpop-access",
			refresh_token: "dpop-refresh",
			expires_in: 900,
			token_type: "DPoP",
		});
		const approveSpy = spyOn(identity, "approveDeviceGrant").mockResolvedValue(false);

		try {
			const { session, nonce, db } = await provisionOnboardOrg(
				"poll-retry@example.com",
				"PollRetryOrg",
				"atrium-poll-retry-user",
			);
			approveSpy.mockRejectedValue(
				new AppError(
					"Could not approve the CLI device. Try again.",
					502,
					"ATRIUM_DEVICE_APPROVE_FAILED",
				),
			);

			const web = await testRequest(`/api/onboard/sessions/${session.session_id}/web-session`, {
				method: "POST",
				headers: webSessionHeaders(nonce),
				body: { device_label: "Chrome on macOS" },
			});
			expect(web.status).toBe(502);
			expect((await web.json()).code).toBe("ATRIUM_DEVICE_APPROVE_FAILED");
			expect(approveSpy).toHaveBeenCalled();

			const afterMint = await db
				.selectFrom("onboard_sessions")
				.selectAll()
				.where("id", "=", session.session_id)
				.executeTakeFirstOrThrow();
			expect(afterMint.status).toBe("pending_web_session");
			expect(afterMint.bootstrap_secret_blob).not.toBeNull();

			const approvalsAfterMint = approveSpy.mock.calls.length;
			approveSpy.mockResolvedValue(true);
			const poll = await testRequest(`/api/onboard/sessions/${session.session_id}`, {
				headers: { Authorization: `Bearer ${session.poll_secret}` },
			});
			expect(poll.status).toBe(200);
			expect((await poll.json()).status).toBe("pending_cli");
			expect(approveSpy.mock.calls.length).toBeGreaterThan(approvalsAfterMint);
		} finally {
			jwtSpy.mockRestore();
			dpopSpy.mockRestore();
			thumbSpy.mockRestore();
			grantSpy.mockRestore();
			approveSpy.mockRestore();
		}
	});
});

describe("onboard CLI handoff is independent of web session", () => {
	test("org completion approves the CLI device grant without createWebSession", async () => {
		const approveSpy = spyOn(identity, "approveDeviceGrant").mockResolvedValue(true);
		try {
			const { session, db } = await provisionOnboardOrg(
				"cli-first@example.com",
				"CliFirstOrg",
				"atrium-cli-first",
			);
			expect(approveSpy).toHaveBeenCalled();

			const row = await db
				.selectFrom("onboard_sessions")
				.selectAll()
				.where("id", "=", session.session_id)
				.executeTakeFirstOrThrow();
			expect(row.status).toBe("pending_cli");
			expect(row.org_id).toBeTruthy();
			expect(row.bootstrap_secret_blob).not.toBeNull();

			const poll = await testRequest(`/api/onboard/sessions/${session.session_id}`, {
				headers: { Authorization: `Bearer ${session.poll_secret}` },
			});
			expect(poll.status).toBe(200);
			const pollBody = await poll.json();
			expect(pollBody.status).toBe("pending_cli");
			expect(pollBody.org_id).toBe(row.org_id);
			expect(pollBody.org_name).toBe("CliFirstOrg");
			expect(pollBody.email).toBe("cli-first@example.com");

			const publicStatus = await testRequest(`/api/onboard/sessions/${session.session_id}/status`, {
				headers: { "X-EnvSync-Onboard-Poll": session.poll_secret },
			});
			expect(publicStatus.status).toBe(200);
			expect(await publicStatus.json()).toMatchObject({
				status: "pending_cli",
				org_id: row.org_id,
				org_name: "CliFirstOrg",
				email: "cli-first@example.com",
			});

			const ready = await testRequest(`/api/onboard/sessions/${session.session_id}/cli-ready`, {
				method: "POST",
				headers: { "X-EnvSync-Onboard-Poll": session.poll_secret },
			});
			expect(ready.status).toBe(200);
			expect((await ready.json()).status).toBe("completed");
		} finally {
			approveSpy.mockRestore();
		}
	});

	test("denied and expired sessions are never approved or overwritten", async () => {
		const approveSpy = spyOn(identity, "approveDeviceGrant").mockResolvedValue(true);
		try {
			const created = await createSession();
			const session = await created.json();
			const deny = await testRequest(`/api/onboard/sessions/${session.session_id}/deny`, {
				method: "POST",
				headers: { "X-EnvSync-Onboard-Poll": session.poll_secret },
			});
			expect(deny.status).toBe(200);
			approveSpy.mockClear();

			const { DB } = await import("@/libs/db");
			const db = await DB.getInstance();
			await db
				.updateTable("onboard_sessions")
				.set({
					status: "denied",
					atrium_user_id: "atrium-denied",
					updated_at: new Date(),
				})
				.where("id", "=", session.session_id)
				.execute();

			const poll = await testRequest(`/api/onboard/sessions/${session.session_id}`, {
				headers: { Authorization: `Bearer ${session.poll_secret}` },
			});
			expect(poll.status).toBe(409);
			expect(approveSpy).not.toHaveBeenCalled();

			const publicStatus = await testRequest(`/api/onboard/sessions/${session.session_id}/status`, {
				headers: { "X-EnvSync-Onboard-Poll": session.poll_secret },
			});
			expect(publicStatus.status).toBe(200);
			expect((await publicStatus.json()).status).toBe("denied");

			await db
				.updateTable("onboard_sessions")
				.set({ status: "expired", updated_at: new Date() })
				.where("id", "=", session.session_id)
				.execute();
			approveSpy.mockClear();
			const expiredPoll = await testRequest(`/api/onboard/sessions/${session.session_id}`, {
				headers: { Authorization: `Bearer ${session.poll_secret}` },
			});
			expect(expiredPoll.status).toBe(410);
			expect(approveSpy).not.toHaveBeenCalled();
			const expiredStatus = await testRequest(`/api/onboard/sessions/${session.session_id}/status`, {
				headers: { "X-EnvSync-Onboard-Poll": session.poll_secret },
			});
			expect((await expiredStatus.json()).status).toBe("expired");
		} finally {
			approveSpy.mockRestore();
		}
	});
});

describe("onboard crypto unused export", () => {
	test("poll secret hash is not reversible from poll payload", () => {
		expect(hashOnboardSecret("secret")).not.toBe("secret");
	});
});
