import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import * as dpop from "@/helpers/dpop";
import * as identity from "@/helpers/identity";
import * as jwt from "@/helpers/jwt";
import { decryptBootstrapSecret } from "@/helpers/onboard-crypto";
import { DB } from "@/libs/db";
import { OnboardingController } from "@/controllers/onboarding.controller";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { InviteService } from "@/services/invite.service";
import { BOOTSTRAP_TTL_MS, OnboardService } from "@/services/onboard.service";
import { config } from "@/utils/env";

import { cleanupDB, seedOrg } from "../helpers/db";
import { testRequest } from "../helpers/request";

const STRONG_PASSWORD = "Str0ng!Passw0rd";

const originalConfig = {
	ENVSYNC_EDITION: config.ENVSYNC_EDITION,
	ENVSYNC_DEPLOYMENT_MODE: config.ENVSYNC_DEPLOYMENT_MODE,
	ENVSYNC_SINGLE_ORG_MODE: config.ENVSYNC_SINGLE_ORG_MODE,
};

function hostedPolicy() {
	Object.assign(config, {
		ENVSYNC_EDITION: "enterprise",
		ENVSYNC_DEPLOYMENT_MODE: "hosted",
		ENVSYNC_SINGLE_ORG_MODE: "false",
	});
	EditionPolicyService.setTestOverrides({ edition: "enterprise", deployment_mode: "hosted" });
}

function selfhostedPolicy() {
	Object.assign(config, {
		ENVSYNC_EDITION: "oss",
		ENVSYNC_DEPLOYMENT_MODE: "selfhosted",
		ENVSYNC_SINGLE_ORG_MODE: "false",
	});
	EditionPolicyService.setTestOverrides({ edition: "oss", deployment_mode: "selfhosted" });
}

function callHandler(
	handler: (c: never) => unknown,
	options: { params?: Record<string, string>; body?: unknown },
) {
	const state: { status: number; body: any } = { status: 200, body: undefined };
	const ctx = {
		req: {
			json: async () => options.body,
			param: (name?: string) => (name ? options.params?.[name] : (options.params ?? {})),
		},
		get: () => undefined,
		json: (body: unknown, status = 200) => {
			state.status = status;
			state.body = body;
			return body;
		},
	};
	return { done: handler(ctx as never) as Promise<unknown>, state };
}

function webSessionHeaders(nonce: string) {
	return {
		"X-EnvSync-Onboard-Nonce": nonce,
		DPoP: "proof",
	};
}

beforeEach(async () => {
	await cleanupDB();
	hostedPolicy();
});

afterEach(() => {
	Object.assign(config, originalConfig);
	EditionPolicyService.clearTestOverrides();
});

describe("invite acceptance web handoff", () => {
	test("user invite handoff is single-use, short-lived, and bound to that password and user", async () => {
		const seed = await seedOrg();
		const invite = await InviteService.createUserInvite(
			"joiner@x.y",
			seed.org.id,
			seed.roles.developer.id,
		);
		const passwordWrite = spyOn(identity, "setDirectoryUserPassword");
		let atriumUserId = "";
		const jwtSpy = spyOn(jwt, "verifyJWTToken").mockImplementation(async () => ({
			sub: atriumUserId,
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

		try {
			const { done, state } = callHandler(OnboardingController.acceptUserInvite, {
				params: { invite_code: invite.invite_token },
				body: { full_name: "Jo Iner", password: STRONG_PASSWORD },
			});
			await done;

			expect(state.status).toBe(200);
			expect(passwordWrite).not.toHaveBeenCalled();
			expect(JSON.stringify(state.body)).not.toContain(STRONG_PASSWORD);
			expect(state.body.complete_url).toContain("/onboard/complete?sid=");
			expect(state.body.browser_nonce).toEqual(expect.any(String));
			expect(state.body.complete_url).not.toContain(state.body.browser_nonce);

			const db = await DB.getInstance();
			const member = await db
				.selectFrom("users")
				.select(["id", "email", "auth_service_id", "org_id"])
				.where("email", "=", "joiner@x.y")
				.executeTakeFirstOrThrow();
			atriumUserId = member.auth_service_id ?? "";
			const row = await db.selectFrom("onboard_sessions").selectAll().executeTakeFirstOrThrow();
			expect(row.user_id).toBe(member.id);
			expect(row.org_id).toBe(member.org_id);
			const memberAtrium = row.atrium_user_id as string | null;
			expect(memberAtrium).toBe(member.auth_service_id as string | null);
			expect(memberAtrium).not.toBe(seed.masterUser.authServiceId);
			expect(row.email_normalized).toBe(member.email);
			expect(row.status).toBe("pending_web_session");
			expect(decryptBootstrapSecret(row.bootstrap_secret_blob ?? "")).toBe(STRONG_PASSWORD);
			const secretTtl = row.bootstrap_secret_expires_at!.getTime() - row.created_at.getTime();
			expect(secretTtl).toBeGreaterThan(0);
			expect(secretTtl).toBeLessThanOrEqual(BOOTSTRAP_TTL_MS);

			const sid = new URL(state.body.complete_url).searchParams.get("sid")!;
			const wrongNonce = await testRequest(`/api/onboard/sessions/${sid}/web-session`, {
				method: "POST",
				headers: webSessionHeaders("not-the-nonce"),
				body: {},
			});
			expect(wrongNonce.status).toBe(401);
			expect((await wrongNonce.json()).code).toBe("ONBOARD_BROWSER_REQUIRED");
			expect(grantSpy).not.toHaveBeenCalled();

			const web = await testRequest(`/api/onboard/sessions/${sid}/web-session`, {
				method: "POST",
				headers: webSessionHeaders(state.body.browser_nonce),
				body: { device_label: "Chrome on macOS" },
			});
			expect(web.status).toBe(200);
			expect(grantSpy).toHaveBeenCalledTimes(1);
			expect(grantSpy.mock.calls[0]?.[0]).toBe("joiner@x.y");
			expect(grantSpy.mock.calls[0]?.[1]).toBe(STRONG_PASSWORD);

			const spent = await db
				.selectFrom("onboard_sessions")
				.select(["bootstrap_secret_blob", "bootstrap_secret_expires_at"])
				.where("id", "=", sid)
				.executeTakeFirstOrThrow();
			expect(spent.bootstrap_secret_blob).toBeNull();
			expect(spent.bootstrap_secret_expires_at).toBeNull();

			const again = await testRequest(`/api/onboard/sessions/${sid}/web-session`, {
				method: "POST",
				headers: webSessionHeaders(state.body.browser_nonce),
				body: {},
			});
			expect(again.status).toBe(410);
			expect((await again.json()).code).toBe("ONBOARD_EXPIRED");
			expect(grantSpy).toHaveBeenCalledTimes(1);
		} finally {
			passwordWrite.mockRestore();
			jwtSpy.mockRestore();
			dpopSpy.mockRestore();
			thumbSpy.mockRestore();
			grantSpy.mockRestore();
		}
	});

	test("an expired invite bootstrap secret is not granted", async () => {
		const seed = await seedOrg();
		const invite = await InviteService.createUserInvite(
			"joiner@x.y",
			seed.org.id,
			seed.roles.developer.id,
		);
		const grantSpy = spyOn(identity, "passwordGrantLogin").mockResolvedValue({
			access_token: "dpop-access",
			expires_in: 900,
			token_type: "DPoP",
		});
		const dpopSpy = spyOn(dpop, "verifyDpopProof").mockResolvedValue("test-jkt");

		try {
			const { done, state } = callHandler(OnboardingController.acceptUserInvite, {
				params: { invite_code: invite.invite_token },
				body: { full_name: "Jo Iner", password: STRONG_PASSWORD },
			});
			await done;
			expect(state.status).toBe(200);

			const db = await DB.getInstance();
			const sid = new URL(state.body.complete_url).searchParams.get("sid")!;
			await db
				.updateTable("onboard_sessions")
				.set({ bootstrap_secret_expires_at: new Date(Date.now() - 1_000) })
				.where("id", "=", sid)
				.execute();

			const web = await testRequest(`/api/onboard/sessions/${sid}/web-session`, {
				method: "POST",
				headers: webSessionHeaders(state.body.browser_nonce),
				body: {},
			});
			expect(web.status).toBe(410);
			expect((await web.json()).code).toBe("ONBOARD_EXPIRED");
			expect(grantSpy).not.toHaveBeenCalled();
			const row = await db
				.selectFrom("onboard_sessions")
				.select("bootstrap_secret_blob")
				.where("id", "=", sid)
				.executeTakeFirstOrThrow();
			expect(decryptBootstrapSecret(row.bootstrap_secret_blob ?? "")).toBe(STRONG_PASSWORD);
		} finally {
			grantSpy.mockRestore();
			dpopSpy.mockRestore();
		}
	});

	test("org invite handoff stores the admin password for that new user only", async () => {
		const passwordWrite = spyOn(identity, "setDirectoryUserPassword");
		try {
			const inviteCode = await InviteService.createOrgInvite("founder@acme.test");
			const { done, state } = callHandler(OnboardingController.acceptOrgInvite, {
				params: { invite_code: inviteCode },
				body: {
					org_data: { name: "Acme Onboard", size: "1-10" },
					user_data: { full_name: "Ada Founder", password: STRONG_PASSWORD },
				},
			});
			await done;

			expect(state.status).toBe(200);
			expect(passwordWrite).not.toHaveBeenCalled();
			expect(state.body.complete_url).toContain("/onboard/complete?sid=");
			expect(JSON.stringify(state.body)).not.toContain(STRONG_PASSWORD);

			const db = await DB.getInstance();
			const admin = await db
				.selectFrom("users")
				.select(["id", "email", "auth_service_id", "org_id"])
				.where("email", "=", "founder@acme.test")
				.executeTakeFirstOrThrow();
			const row = await db.selectFrom("onboard_sessions").selectAll().executeTakeFirstOrThrow();
			expect(row.user_id).toBe(admin.id);
			expect(row.org_id).toBe(admin.org_id);
			expect(row.atrium_user_id as string | null).toBe(admin.auth_service_id as string | null);
			expect(row.email_normalized).toBe(admin.email);
			expect(decryptBootstrapSecret(row.bootstrap_secret_blob ?? "")).toBe(STRONG_PASSWORD);
			const secretTtl = row.bootstrap_secret_expires_at!.getTime() - Date.now();
			expect(secretTtl).toBeGreaterThan(0);
			expect(secretTtl).toBeLessThanOrEqual(BOOTSTRAP_TTL_MS);
			expect(new URL(state.body.complete_url).origin).toBe(new URL(config.DASHBOARD_URL).origin);
		} finally {
			passwordWrite.mockRestore();
		}
	});

	test("an existing identity is not handed a session and its password is not replaced", async () => {
		const seedA = await seedOrg({ orgName: "Alpha", orgSlug: "alpha", masterEmail: "a@x.y" });
		const seedB = await seedOrg({ orgName: "Beta", orgSlug: "beta", masterEmail: "b@x.y" });
		const invite = await InviteService.createUserInvite("a@x.y", seedB.org.id, seedB.roles.developer.id);
		const passwordWrite = spyOn(identity, "setDirectoryUserPassword");

		try {
			const { done, state } = callHandler(OnboardingController.acceptUserInvite, {
				params: { invite_code: invite.invite_token },
				body: { full_name: "A User", password: STRONG_PASSWORD },
			});
			await done;

			expect(state.status).toBe(200);
			expect(state.body.complete_url).toBeNull();
			expect(state.body.browser_nonce).toBeNull();
			expect(passwordWrite).not.toHaveBeenCalled();
			const sessions = await (await DB.getInstance()).selectFrom("onboard_sessions").select("id").execute();
			expect(sessions).toHaveLength(0);
			expect(seedA.masterUser.authServiceId).not.toBe(seedB.masterUser.authServiceId);
		} finally {
			passwordWrite.mockRestore();
		}
	});

	test("someone who is already a member does not get a handoff", async () => {
		const seed = await seedOrg();
		const invite = await InviteService.createUserInvite(
			"joiner@x.y",
			seed.org.id,
			seed.roles.developer.id,
		);
		const db = await DB.getInstance();
		await db
			.insertInto("users")
			.values({
				id: crypto.randomUUID(),
				email: "joiner@x.y",
				org_id: seed.org.id,
				role_id: seed.roles.developer.id,
				auth_service_id: `atrium-test-${crypto.randomUUID().slice(0, 8)}`,
				full_name: "Jo Iner",
				is_active: true,
				created_at: new Date(),
				updated_at: new Date(),
			})
			.execute();

		const { done, state } = callHandler(OnboardingController.acceptUserInvite, {
			params: { invite_code: invite.invite_token },
			body: { full_name: "Jo Iner", password: STRONG_PASSWORD },
		});
		await done;

		expect(state.status).toBe(200);
		expect(state.body.complete_url).toBeNull();
		expect(state.body.browser_nonce).toBeNull();
		const sessions = await db.selectFrom("onboard_sessions").select("id").execute();
		expect(sessions).toHaveLength(0);
	});

	test("a handoff for a different user, org, or missing password is refused", async () => {
		const seed = await seedOrg();
		const before = await (await DB.getInstance()).selectFrom("onboard_sessions").select("id").execute();

		await expect(
			OnboardService.createInviteHandoff({
				email: "victim@x.y",
				userId: seed.masterUser.id,
				orgId: seed.org.id,
				password: STRONG_PASSWORD,
			}),
		).rejects.toThrow(/does not match this user/);

		await expect(
			OnboardService.createInviteHandoff({
				email: seed.masterUser.email,
				userId: seed.masterUser.id,
				orgId: crypto.randomUUID(),
				password: STRONG_PASSWORD,
			}),
		).rejects.toThrow(/does not match this user/);

		await expect(
			OnboardService.createInviteHandoff({
				email: seed.masterUser.email,
				userId: seed.masterUser.id,
				orgId: seed.org.id,
				password: "",
			}),
		).rejects.toThrow(/Password is required/);

		const after = await (await DB.getInstance()).selectFrom("onboard_sessions").select("id").execute();
		expect(after).toHaveLength(before.length);
	});

	test("self-hosted acceptance does not store a bootstrap secret", async () => {
		selfhostedPolicy();
		const seed = await seedOrg();
		const invite = await InviteService.createUserInvite(
			"joiner@x.y",
			seed.org.id,
			seed.roles.developer.id,
		);

		const { done, state } = callHandler(OnboardingController.acceptUserInvite, {
			params: { invite_code: invite.invite_token },
			body: { full_name: "Jo Iner", password: STRONG_PASSWORD },
		});
		await done;

		expect(state.status).toBe(200);
		expect(state.body.complete_url).toBeNull();
		expect(state.body.browser_nonce).toBeNull();
		const sessions = await (await DB.getInstance()).selectFrom("onboard_sessions").select("id").execute();
		expect(sessions).toHaveLength(0);
	});
});
