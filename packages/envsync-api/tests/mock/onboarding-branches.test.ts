import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { DB } from "@/libs/db";
import { OnboardingController } from "@/controllers/onboarding.controller";
import { SetupController } from "@/controllers/setup.controller";
import { CertificateService } from "@/services/certificate.service";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { InviteService } from "@/services/invite.service";
import { acceptOrgInviteRequestBodySchema } from "@/validators/onboarding.validator";
import { config } from "@/utils/env";

import { cleanupDB, seedOrg, seedUser } from "../helpers/db";
import { testRequest } from "../helpers/request";
import { mailCalls } from "../helpers/setup";

const STRONG_PASSWORD = "Str0ng!Passw0rd";
const SETUP_TOKEN = "es_setup_testtoken1234567890ab";

const originalConfig = {
	ENVSYNC_EDITION: config.ENVSYNC_EDITION,
	ENVSYNC_DEPLOYMENT_MODE: config.ENVSYNC_DEPLOYMENT_MODE,
	ENVSYNC_SINGLE_ORG_MODE: config.ENVSYNC_SINGLE_ORG_MODE,
	ENVSYNC_MAX_ORGS: config.ENVSYNC_MAX_ORGS,
	ENVSYNC_SETUP_TOKEN: (config as { ENVSYNC_SETUP_TOKEN?: string }).ENVSYNC_SETUP_TOKEN,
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

/** Minimal Hono Context for driving controller handlers directly. */
function callHandler(
	handler: (c: never) => unknown,
	options: {
		params?: Record<string, string>;
		body?: unknown;
		vars?: Record<string, string>;
	},
) {
	const state: { status: number; body: any } = { status: 200, body: undefined };
	const ctx = {
		req: {
			json: async () => options.body,
			param: (name?: string) => (name ? options.params?.[name] : (options.params ?? {})),
		},
		get: (key: string) => options.vars?.[key],
		json: (body: unknown, status = 200) => {
			state.status = status;
			state.body = body;
			return body;
		},
	};
	return { done: handler(ctx as never) as Promise<unknown>, state };
}

beforeEach(async () => {
	await cleanupDB();
	EditionPolicyService.clearTestOverrides();
	mailCalls.length = 0;
});

afterEach(() => {
	Object.assign(config, originalConfig);
	EditionPolicyService.clearTestOverrides();
});

describe("OnboardingController org invite branches", () => {
	test("onboarding rejects a missing org name", async () => {
		hostedPolicy();
		const inviteCode = await InviteService.createOrgInvite("founder@acme.test");

		const { done, state } = callHandler(OnboardingController.acceptOrgInvite, {
			params: { invite_code: inviteCode },
			body: {
				org_data: { size: "1-10" },
				user_data: { full_name: "Ada Founder", password: STRONG_PASSWORD },
			},
		});
		await done;

		expect(state.status).toBe(400);
		expect(state.body).toEqual({ error: "All fields are required." });
		const orgs = await (await DB.getInstance()).selectFrom("orgs").select("id").execute();
		expect(orgs.length).toBe(0);
	});

	test("org invite creation emails the accept link", async () => {
		hostedPolicy();

		const missing = callHandler(OnboardingController.createOrgInvite, { body: {} });
		await missing.done;
		expect(missing.state.status).toBe(400);
		expect(missing.state.body).toEqual({ error: "Email is required." });

		const { done, state } = callHandler(OnboardingController.createOrgInvite, {
			body: { email: "founder@acme.test" },
		});
		await done;

		expect(state.status).toBe(201);
		const sent = mailCalls.find(call => call.fn === "onOrgOnboardingInvite");
		expect(sent?.args[0]).toBe("founder@acme.test");
		expect(String(sent?.args[1]?.accept_link)).toContain("/auth?invite_code=");
	});

	test("org invite lookup returns the pending invite", async () => {
		hostedPolicy();
		const inviteCode = await InviteService.createOrgInvite("founder@acme.test");

		const { done, state } = callHandler(OnboardingController.getOrgInviteByCode, {
			params: { invite_code: inviteCode },
		});
		await done;

		expect(state.status).toBe(200);
		expect(state.body.invite.invite_token).toBe(inviteCode);
		expect(state.body.invite.is_accepted).toBe(false);
	});

	test("onboarding rejects a weak admin password", async () => {
		hostedPolicy();
		const inviteCode = await InviteService.createOrgInvite("founder@acme.test");

		const { done, state } = callHandler(OnboardingController.acceptOrgInvite, {
			params: { invite_code: inviteCode },
			body: {
				org_data: { name: "Acme" },
				user_data: { full_name: "Ada Founder", password: "password" },
			},
		});
		await done;

		expect(state.status).toBe(400);
		expect(String(state.body.error)).toContain("Password must be at least 8 characters");
	});

	test("accepting an org invite provisions the organization", async () => {
		hostedPolicy();
		const inviteCode = await InviteService.createOrgInvite("founder@acme.test");

		const { done, state } = callHandler(OnboardingController.acceptOrgInvite, {
			params: { invite_code: inviteCode },
			body: {
				org_data: { name: "Acme Onboard", size: "1-10", website: "https://acme.test" },
				user_data: { full_name: "Ada Founder", password: STRONG_PASSWORD },
			},
		});
		await done;

		expect(state.status).toBe(200);
		expect(state.body.message).toBe("Organization created successfully.");
		expect(state.body.generated_certificate_bundle).toBeTruthy();
		expect(state.body.generated_certificate_bundle.member_key_pem).toBeUndefined();
		expect(JSON.stringify(state.body)).not.toContain("BEGIN PRIVATE KEY");
		expect(JSON.stringify(state.body)).not.toContain("BEGIN EC PRIVATE KEY");

		const db = await DB.getInstance();
		const org = await db.selectFrom("orgs").select(["id", "name"]).executeTakeFirst();
		expect(org?.name).toBe("Acme Onboard");
		const admin = await db
			.selectFrom("users")
			.select(["email", "org_id"])
			.where("email", "=", "founder@acme.test")
			.executeTakeFirst();
		expect(admin?.org_id).toBe(org?.id);

		const invite = await InviteService.getOrgInviteByCode(inviteCode);
		expect(invite.is_accepted).toBe(true);
	});

	test("org invite website is optional and must be http(s) when provided", async () => {
		const valid = acceptOrgInviteRequestBodySchema.parse({
			org_data: { name: "Acme", size: "small" },
			user_data: { full_name: "Ada Founder", password: STRONG_PASSWORD },
		});
		expect(valid.org_data.website).toBeUndefined();

		const emptyWebsite = acceptOrgInviteRequestBodySchema.parse({
			org_data: { name: "Acme", size: "small", website: "" },
			user_data: { full_name: "Ada Founder", password: STRONG_PASSWORD },
		});
		expect(emptyWebsite.org_data.website).toBe("");

		expect(() =>
			acceptOrgInviteRequestBodySchema.parse({
				org_data: { name: "Acme", size: "small", website: "ftp://example.com" },
				user_data: { full_name: "Ada Founder", password: STRONG_PASSWORD },
			}),
		).toThrow();

		hostedPolicy();
		const invalid = await testRequest("/api/onboarding/org/unused/accept", {
			method: "PUT",
			body: {
				org_data: { name: "Acme", size: "small", website: "not-a-url" },
				user_data: { full_name: "Ada Founder", password: STRONG_PASSWORD },
			},
		});
		expect(invalid.status).toBe(400);

		const omitted = await testRequest("/api/onboarding/org/unused/accept", {
			method: "PUT",
			body: {
				org_data: { name: "Acme", size: "small" },
				user_data: { full_name: "Ada Founder", password: STRONG_PASSWORD },
			},
		});
		expect(omitted.status).toBe(404);
	});

	test("an accepted org invite code cannot be reused", async () => {
		hostedPolicy();
		const inviteCode = await InviteService.createOrgInvite("founder@acme.test");
		const invite = await InviteService.getOrgInviteByCode(inviteCode);
		await InviteService.updateOrgInvite(invite.id, { is_accepted: true });

		const { done, state } = callHandler(OnboardingController.acceptOrgInvite, {
			params: { invite_code: inviteCode },
			body: {
				org_data: { name: "Acme Onboard" },
				user_data: { full_name: "Ada Founder", password: STRONG_PASSWORD },
			},
		});
		await done;

		expect(state.status).toBe(400);
		expect(state.body).toEqual({ error: "Invite already accepted." });
	});
});

describe("OnboardingController user invite branches", () => {
	test("user invite creation requires an email and a role", async () => {
		const seed = await seedOrg();
		const { done, state } = callHandler(OnboardingController.createUserInvite, {
			vars: { org_id: seed.org.id, user_id: seed.masterUser.id },
			body: {},
		});
		await done;

		expect(state.status).toBe(400);
		expect(state.body).toEqual({ error: "Email and role ID are required." });
	});

	test("user invite creation mails the accept link and writes an audit row", async () => {
		const seed = await seedOrg();
		const { done, state } = callHandler(OnboardingController.createUserInvite, {
			vars: { org_id: seed.org.id, user_id: seed.masterUser.id },
			body: { email: "joiner@x.y", role_id: seed.roles.developer.id },
		});
		await done;

		expect(state.status).toBe(201);
		expect(state.body.account_exists).toBe(false);

		const sent = mailCalls.find(call => call.fn === "onUserOnboardingInvite");
		expect(sent?.args[0]).toBe("joiner@x.y");
		expect(String(sent?.args[1]?.accept_link)).toContain("/auth?invite_code=");

		const db = await DB.getInstance();
		const audit = await db
			.selectFrom("audit_log")
			.select("action")
			.where("action", "=", "user_invite_created")
			.execute();
		expect(audit.length).toBe(1);
	});

	test("user invite lookup reports an existing account", async () => {
		const seedA = await seedOrg({ orgName: "Alpha", orgSlug: "alpha", masterEmail: "a@x.y" });
		const seedB = await seedOrg({ orgName: "Beta", orgSlug: "beta", masterEmail: "b@x.y" });
		const invite = await InviteService.createUserInvite(
			"a@x.y",
			seedB.org.id,
			seedB.roles.developer.id,
		);

		const known = callHandler(OnboardingController.getUserInviteByCode, {
			params: { invite_code: invite.invite_token },
		});
		await known.done;
		expect(known.state.status).toBe(200);
		expect(known.state.body.invite.account_exists).toBe(true);
		expect(seedA.masterUser.email).toBe("a@x.y");

		const fresh = await InviteService.createUserInvite(
			"newcomer@x.y",
			seedB.org.id,
			seedB.roles.developer.id,
		);
		const unknown = callHandler(OnboardingController.getUserInviteByCode, {
			params: { invite_code: fresh.invite_token },
		});
		await unknown.done;
		expect(unknown.state.status).toBe(200);
		expect(unknown.state.body.invite.account_exists).toBe(false);
	});

	test("user invite acceptance requires a full name and a password", async () => {
		const seed = await seedOrg();
		const invite = await InviteService.createUserInvite(
			"joiner@x.y",
			seed.org.id,
			seed.roles.developer.id,
		);

		const { done, state } = callHandler(OnboardingController.acceptUserInvite, {
			params: { invite_code: invite.invite_token },
			body: { full_name: "", password: "" },
		});
		await done;

		expect(state.status).toBe(400);
		expect(state.body).toEqual({ error: "All fields are required." });
	});

	test("user invite acceptance rejects a weak password", async () => {
		const seed = await seedOrg();
		const invite = await InviteService.createUserInvite(
			"joiner@x.y",
			seed.org.id,
			seed.roles.developer.id,
		);

		const { done, state } = callHandler(OnboardingController.acceptUserInvite, {
			params: { invite_code: invite.invite_token },
			body: { full_name: "Jo Iner", password: "weak" },
		});
		await done;

		expect(state.status).toBe(400);
		expect(String(state.body.error)).toContain("Password must be at least 8 characters");
	});

	test("accepting a user invite creates the member", async () => {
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
		expect(state.body.message).toBe("User invite accepted successfully.");
		expect(state.body.generated_certificate_bundle).toBeNull();

		const db = await DB.getInstance();
		const member = await db
			.selectFrom("users")
			.select(["email", "org_id"])
			.where("email", "=", "joiner@x.y")
			.executeTakeFirst();
		expect(member?.org_id).toBe(seed.org.id);
		const accepted = await InviteService.getUserInviteByCode(invite.invite_token);
		expect(accepted.is_accepted).toBe(true);
	});

	test("accepting a user invite for an existing identity adds a membership", async () => {
		const seedA = await seedOrg({ orgName: "Alpha", orgSlug: "alpha", masterEmail: "a@x.y" });
		const seedB = await seedOrg({ orgName: "Beta", orgSlug: "beta", masterEmail: "b@x.y" });
		const invite = await InviteService.createUserInvite(
			"a@x.y",
			seedB.org.id,
			seedB.roles.developer.id,
		);

		const { done, state } = callHandler(OnboardingController.acceptUserInvite, {
			params: { invite_code: invite.invite_token },
			body: { full_name: "A User", password: STRONG_PASSWORD },
		});
		await done;

		expect(state.status).toBe(200);
		expect(state.body.message).toBe("User invite accepted successfully.");

		const db = await DB.getInstance();
		const memberships = await db
			.selectFrom("users")
			.select("org_id")
			.where("email", "=", "a@x.y")
			.execute();
		expect(memberships.length).toBe(2);
		expect(memberships.map(row => row.org_id).sort()).toEqual(
			[seedA.org.id, seedB.org.id].sort(),
		);
	});

	test("accepting a user invite for an existing member is a no-op", async () => {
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
		expect(state.body).toEqual({
			message: "User is already a member of this organization.",
			generated_certificate_bundle: null,
			complete_url: null,
			browser_nonce: null,
		});
		const accepted = await InviteService.getUserInviteByCode(invite.invite_token);
		expect(accepted.is_accepted).toBe(true);
	});

	test("accepting a user invite issues a member certificate when the org has a CA", async () => {
		const seed = await seedOrg();
		await CertificateService.initOrgCA(
			seed.org.id,
			seed.org.name,
			seed.masterUser.id,
			"Test organization CA",
			{ issued_source: "test" },
			{ is_system_generated: true },
		);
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
		expect(state.body.generated_certificate_bundle).toBeTruthy();
		expect(state.body.generated_certificate_bundle.member_certificate_id).toBeTruthy();
		expect(state.body.generated_certificate_bundle.is_system_generated).toBe(true);
		expect(state.body.generated_certificate_bundle.member_key_pem).toBeUndefined();
		const serialized = JSON.stringify(state.body);
		expect(serialized).not.toContain("BEGIN PRIVATE KEY");
		expect(serialized).not.toContain("BEGIN EC PRIVATE KEY");
	});

	test("updating a user invite changes the role", async () => {
		const seed = await seedOrg();
		const invite = await InviteService.createUserInvite(
			"joiner@x.y",
			seed.org.id,
			seed.roles.developer.id,
		);

		const missing = callHandler(OnboardingController.updateUserInvite, {
			params: { invite_code: invite.invite_token },
			vars: { org_id: seed.org.id, user_id: seed.masterUser.id },
			body: {},
		});
		await missing.done;
		expect(missing.state.status).toBe(400);
		expect(missing.state.body).toEqual({ error: "All fields are required." });

		const { done, state } = callHandler(OnboardingController.updateUserInvite, {
			params: { invite_code: invite.invite_token },
			vars: { org_id: seed.org.id, user_id: seed.masterUser.id },
			body: { role_id: seed.roles.manager.id },
		});
		await done;

		expect(state.status).toBe(200);
		const updated = await InviteService.getUserInviteByCode(invite.invite_token);
		expect(updated.role_id).toBe(seed.roles.manager.id);
	});

	test("deleting a user invite removes it", async () => {
		const seed = await seedOrg();
		const invite = await InviteService.createUserInvite(
			"joiner@x.y",
			seed.org.id,
			seed.roles.developer.id,
		);

		const missing = callHandler(OnboardingController.deleteUserInvite, {
			vars: { org_id: seed.org.id, user_id: seed.masterUser.id },
			params: {},
		});
		await missing.done;
		expect(missing.state.status).toBe(400);
		expect(missing.state.body).toEqual({ error: "Invite id is required." });

		const { done, state } = callHandler(OnboardingController.deleteUserInvite, {
			vars: { org_id: seed.org.id, user_id: seed.masterUser.id },
			params: { invite_id: invite.id },
		});
		await done;

		expect(state.status).toBe(200);
		const db = await DB.getInstance();
		const rows = await db.selectFrom("invite_user").select("id").execute();
		expect(rows.length).toBe(0);
	});

	test("another organization's invite cannot be edited or deleted", async () => {
		const seed = await seedOrg();
		const other = await seedOrg();
		const invite = await InviteService.createUserInvite("joiner@x.y", seed.org.id, seed.roles.developer.id);
		const vars = { org_id: other.org.id, user_id: other.masterUser.id };

		const edit = callHandler(OnboardingController.updateUserInvite, {
			params: { invite_code: invite.invite_token },
			vars,
			body: { role_id: other.roles.master.id },
		});
		await edit.done;
		expect(edit.state).toEqual({ status: 404, body: { error: "Invite not found." } });

		const remove = callHandler(OnboardingController.deleteUserInvite, { params: { invite_id: invite.id }, vars });
		await remove.done;
		expect(remove.state).toEqual({ status: 404, body: { error: "Invite not found." } });

		const kept = await InviteService.getUserInviteByCode(invite.invite_token);
		expect(kept.role_id).toBe(seed.roles.developer.id);
	});

	test("listing user invites returns the pending invites", async () => {
		const seed = await seedOrg();
		await InviteService.createUserInvite("joiner@x.y", seed.org.id, seed.roles.developer.id);

		const { done, state } = callHandler(OnboardingController.getAllUserInvites, {
			vars: { org_id: seed.org.id, user_id: seed.masterUser.id },
		});
		await done;

		expect(state.status).toBe(200);
		expect(state.body.invites.length).toBe(1);
		expect(state.body.invites[0].email).toBe("joiner@x.y");
	});
});

describe("SetupController setup branches", () => {
	const setupBody = {
		org_name: "First Org",
		admin_email: "admin@first.test",
		admin_full_name: "First Admin",
		admin_password: STRONG_PASSWORD,
	};

	test("a non-admin cannot finish setup", async () => {
		selfhostedPolicy();
		(config as { ENVSYNC_SETUP_TOKEN?: string }).ENVSYNC_SETUP_TOKEN = SETUP_TOKEN;
		const seed = await seedOrg();

		// No operator setup token at all.
		const anonymous = await testRequest("/api/setup/org", {
			method: "POST",
			body: setupBody,
		});
		expect(anonymous.status).toBe(401);
		expect((await anonymous.json()).code).toBe("SETUP_TOKEN_INVALID");

		// A signed-in non-admin member has no business finishing setup either.
		const viewer = await seedUser(seed.org.id, seed.roles.viewer.id);
		const member = await testRequest("/api/setup/org", {
			method: "POST",
			token: viewer.token,
			body: setupBody,
		});
		expect(member.status).toBe(401);
		expect((await member.json()).code).toBe("SETUP_TOKEN_INVALID");

		// A wrong token is refused the same way.
		const wrong = await testRequest("/api/setup/org", {
			method: "POST",
			headers: { "X-EnvSync-Setup-Token": "not-the-setup-token" },
			body: setupBody,
		});
		expect(wrong.status).toBe(401);
		expect((await wrong.json()).code).toBe("SETUP_TOKEN_INVALID");

		// Only the pre-seeded org exists; setup provisioned nothing.
		const orgs = await (await DB.getInstance()).selectFrom("orgs").select("name").execute();
		expect(orgs.map(org => org.name)).toEqual(["Test Org"]);
	});

	test("setup token reuse is refused", async () => {
		selfhostedPolicy();
		(config as { ENVSYNC_SETUP_TOKEN?: string }).ENVSYNC_SETUP_TOKEN = SETUP_TOKEN;

		// The setup token is the operator's bootstrap credential: the first use
		// provisions the first organization.
		const first = await testRequest("/api/setup/org", {
			method: "POST",
			headers: { "X-EnvSync-Setup-Token": SETUP_TOKEN },
			body: setupBody,
		});
		expect(first.status).toBe(201);
		const firstBody = await first.json();
		expect(firstBody.first_org).toBe(true);
		expect(firstBody.source).toBe("selfhost_bootstrap");

		// Reusing the same setup token for another organization is refused on
		// the default single-organization deployment.
		const second = await testRequest("/api/setup/org", {
			method: "POST",
			headers: { "X-EnvSync-Setup-Token": SETUP_TOKEN },
			body: {
				org_name: "Second Org",
				admin_email: "admin@second.test",
				admin_password: STRONG_PASSWORD,
			},
		});
		expect(second.status).toBe(409);
		expect((await second.json()).code).toBe("ORG_LIMIT_REACHED");

		const orgs = await (await DB.getInstance()).selectFrom("orgs").select("name").execute();
		expect(orgs.length).toBe(1);
		expect(orgs[0].name).toBe("First Org");
	});

	test("setup status reports the bootstrap channel", async () => {
		selfhostedPolicy();
		(config as { ENVSYNC_SETUP_TOKEN?: string }).ENVSYNC_SETUP_TOKEN = SETUP_TOKEN;

		const before = await testRequest("/api/setup/status", {
			headers: { "X-EnvSync-Setup-Token": SETUP_TOKEN },
		});
		expect(before.status).toBe(200);
		const beforeBody = await before.json();
		expect(beforeBody.org_count).toBe(0);
		expect(beforeBody.channel).toBe("selfhost_bootstrap");
		expect(beforeBody.first_org_ready).toBe(false);

		await seedOrg();

		const after = await testRequest("/api/setup/status", {
			headers: { "X-EnvSync-Setup-Token": SETUP_TOKEN },
		});
		expect(after.status).toBe(200);
		const afterBody = await after.json();
		expect(afterBody.org_count).toBe(1);
		expect(afterBody.channel).toBe("selfhost_cli");
		expect(afterBody.first_org_ready).toBe(true);
	});

	test("setup rejects an invalid payload and a weak password", async () => {
		selfhostedPolicy();

		const invalid = callHandler(SetupController.createOrg, { body: {} });
		await invalid.done;
		expect(invalid.state.status).toBe(400);
		expect(invalid.state.body).toEqual({
			error: "org_name, admin_email, and admin_password are required.",
			code: "SETUP_ORG_INVALID",
		});

		const weak = callHandler(SetupController.createOrg, {
			body: {
				org_name: "First Org",
				admin_email: "admin@first.test",
				admin_password: "password",
			},
		});
		await weak.done;
		expect(weak.state.status).toBe(400);
		expect(weak.state.body.code).toBe("SETUP_PASSWORD_WEAK");
	});
});
