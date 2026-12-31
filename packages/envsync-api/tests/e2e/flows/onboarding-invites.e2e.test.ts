/**
 * E2E: Onboarding invites — org invite + user invite CRUD
 *
 * Uses real PostgreSQL and OpenFGA.
 * Note: We skip the acceptance flow because acceptOrgInvite calls
 * createAtriumTestUser() which is not mocked in E2E.
 */
import { beforeAll, describe, expect, test } from "bun:test";

import { testRequest } from "../../helpers/request";
import {
	seedE2EOrg,
	seedE2EUser,
	setupE2EUserPermissions,
	checkServiceHealth,
	type E2ESeed,
} from "../helpers/real-auth";

let seed: E2ESeed;
let viewerUser: { id: string; token: string };

beforeAll(async () => {
	await checkServiceHealth();
	seed = await seedE2EOrg();

	viewerUser = await seedE2EUser(seed.org.id, seed.roles.viewer.id);
	await setupE2EUserPermissions(viewerUser.id, seed.org.id, { can_view: true });
});

describe("Onboarding Invites E2E", () => {
	let orgInviteCode: string;
	let userInviteCode: string;
	let userInviteId: string;

	let orgInviteEmail: string;

	test("create org invite", async () => {
		orgInviteEmail = `org-invite-${Date.now()}@test.local`;
		const res = await testRequest("/api/onboarding/org", {
			method: "POST",
			surface: "management",
			body: { email: orgInviteEmail },
		});
		expect(res.status).toBe(201);

		const body = await res.json<{ message: string; invite_code?: string }>();
		expect(body.message).toBeDefined();
		if (body.invite_code) {
			orgInviteCode = body.invite_code;
		}
	});

	test("get org invite by code", async () => {
		// Create returns a message only. The token is stored on invite_org.
		if (!orgInviteCode) {
			const { DB } = await import("@/libs/db");
			const db = await DB.getInstance();
			const row = await db
				.selectFrom("invite_org")
				.select("invite_token")
				.where("email", "=", orgInviteEmail)
				.executeTakeFirst();
			orgInviteCode = row?.invite_token ?? "";
		}
		expect(orgInviteCode).not.toBe("");

		const res = await testRequest(`/api/onboarding/org/${orgInviteCode}`, {
			surface: "management",
		});
		expect(res.status).toBe(200);

		const body = await res.json<{ invite?: { email?: string } }>();
		expect(body.invite?.email).toBe(orgInviteEmail);

		const missing = await testRequest("/api/onboarding/org/nonexistent-code", {
			surface: "management",
		});
		expect(missing.status).toBe(404);
	});

	test("create user invite", async () => {
		const res = await testRequest("/api/onboarding/user", {
			method: "POST",
			token: seed.masterUser.token,
			surface: "management",
			body: {
				email: "user-invite-e2e@test.local",
				role_id: seed.roles.developer.id,
			},
		});
		expect(res.status).toBe(201);

		const body = await res.json<{ message: string }>();
		expect(body.message).toBeDefined();
	});

	test("list user invites", async () => {
		const res = await testRequest("/api/onboarding/user", {
			token: seed.masterUser.token,
			surface: "management",
		});
		expect(res.status).toBe(200);

		const body = await res.json<{ invites: any[] }>();
		expect(body.invites).toBeArray();
		expect(body.invites.length).toBeGreaterThan(0);

		// Capture invite code and id for subsequent tests
		const invite = body.invites.find(
			(i: any) => i.email === "user-invite-e2e@test.local",
		);
		expect(invite).toBeDefined();
		userInviteCode = invite.invite_token;
		userInviteId = invite.id;
	});

	test("get user invite by code", async () => {
		const res = await testRequest(
			`/api/onboarding/user/${userInviteCode}`,
			{
				surface: "management",
			},
		);
		expect(res.status).toBe(200);

		const body = await res.json<{ invite: { email: string } }>();
		expect(body.invite).toBeDefined();
		expect(body.invite.email).toBe("user-invite-e2e@test.local");
	});

	test("update user invite", async () => {
		const res = await testRequest(
			`/api/onboarding/user/${userInviteCode}`,
			{
				method: "PATCH",
				token: seed.masterUser.token,
				surface: "management",
				body: { role_id: seed.roles.viewer.id },
			},
		);
		expect(res.status).toBe(200);
	});

	test("another organization cannot edit or delete the invite", async () => {
		const other = await seedE2EOrg();
		const edit = await testRequest(`/api/onboarding/user/${userInviteCode}`, {
			method: "PATCH",
			token: other.masterUser.token,
			surface: "management",
			body: { role_id: other.roles.viewer.id },
		});
		expect(edit.status).toBe(404);
		const remove = await testRequest(`/api/onboarding/user/${userInviteId}`, {
			method: "DELETE",
			token: other.masterUser.token,
			surface: "management",
		});
		expect(remove.status).toBe(404);
	});

	test("delete user invite", async () => {
		const res = await testRequest(
			`/api/onboarding/user/${userInviteId}`,
			{
				method: "DELETE",
				token: seed.masterUser.token,
				surface: "management",
			},
		);
		expect(res.status).toBe(200);
	});

	test("viewer cannot create invite (403)", async () => {
		const res = await testRequest("/api/onboarding/user", {
			method: "POST",
			token: viewerUser.token,
			surface: "management",
			body: {
				email: "should-fail@test.local",
				role_id: seed.roles.viewer.id,
			},
		});
		expect(res.status).toBe(403);
	});
});
