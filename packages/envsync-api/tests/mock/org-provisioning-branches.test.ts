import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { ConflictError } from "@/libs/errors";
import { DB } from "@/libs/db";
import { CertificateService } from "@/services/certificate.service";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { InviteService } from "@/services/invite.service";
import { OrgFeatureGrantService } from "@/services/org-feature-grant.service";
import { OrgProvisioningService } from "@/services/org-provisioning.service";
import { PlatformOrgService } from "@/services/platform-org.service";
import { config } from "@/utils/env";

import { cleanupDB, seedOrg } from "../helpers/db";
import { testRequest } from "../helpers/request";

const STRONG_PASSWORD = "Str0ng!Passw0rd";

const originalConfig = {
	ENVSYNC_EDITION: config.ENVSYNC_EDITION,
	ENVSYNC_DEPLOYMENT_MODE: config.ENVSYNC_DEPLOYMENT_MODE,
	ENVSYNC_SINGLE_ORG_MODE: config.ENVSYNC_SINGLE_ORG_MODE,
	ENVSYNC_MAX_ORGS: config.ENVSYNC_MAX_ORGS,
	ENVSYNC_PLATFORM_ADMIN_TOKEN: (config as { ENVSYNC_PLATFORM_ADMIN_TOKEN?: string })
		.ENVSYNC_PLATFORM_ADMIN_TOKEN,
};

function hostedPolicy() {
	Object.assign(config, {
		ENVSYNC_EDITION: "enterprise",
		ENVSYNC_DEPLOYMENT_MODE: "hosted",
		ENVSYNC_SINGLE_ORG_MODE: "false",
	});
	EditionPolicyService.setTestOverrides({ edition: "enterprise", deployment_mode: "hosted" });
}

function adminUser(email: string) {
	return {
		email,
		full_name: "Ow Ner",
		password: STRONG_PASSWORD,
	};
}

beforeEach(async () => {
	await cleanupDB();
	EditionPolicyService.clearTestOverrides();
});

afterEach(() => {
	Object.assign(config, originalConfig);
	EditionPolicyService.clearTestOverrides();
});

describe("OrgProvisioningService.provisionOrganization branches", () => {
	test("a second provision of the same org does not duplicate it", async () => {
		hostedPolicy();

		const first = await OrgProvisioningService.provisionOrganization({
			org: { name: "Acme", slug: "acme" },
			adminUser: adminUser("owner@acme.test"),
			source: "hosted_ops",
		});
		expect(first.org_id).toBeTruthy();

		// The same org (same slug) through the platform channel is refused the
		// same way.
		await expect(
			PlatformOrgService.provision({
				mode: "fresh_tenant",
				organization_name: "Acme",
				slug: "acme",
				admin_email: "second@acme.test",
			}),
		).rejects.toMatchObject({ code: "ORG_ALREADY_ONBOARDED", statusCode: 409 });

		// And through the plain provisioning service again.
		await expect(
			OrgProvisioningService.provisionOrganization({
				org: { name: "Acme", slug: "acme" },
				adminUser: adminUser("third@acme.test"),
				source: "hosted_ops",
			}),
		).rejects.toMatchObject({ code: "ORG_ALREADY_ONBOARDED", statusCode: 409 });

		const db = await DB.getInstance();
		const orgs = await db.selectFrom("orgs").select(["id", "slug"]).execute();
		expect(orgs.length).toBe(1);
		expect(orgs[0].slug).toBe("acme");
	});

	test("provisioning failure leaves no half-written org", async () => {
		hostedPolicy();

		const original = CertificateService.initOrgCA;
		CertificateService.initOrgCA = async () => {
			throw new Error("kms unavailable");
		};
		try {
			await expect(
				OrgProvisioningService.provisionOrganization({
					org: { name: "Broken Org", slug: "broken-org" },
					adminUser: adminUser("owner@broken.test"),
					source: "hosted_ops",
				}),
			).rejects.toThrow("kms unavailable");
		} finally {
			CertificateService.initOrgCA = original;
		}

		const db = await DB.getInstance();
		const orgs = await db.selectFrom("orgs").select("id").execute();
		const roles = await db.selectFrom("org_role").select("id").execute();
		const users = await db.selectFrom("users").select("id").execute();
		expect(orgs.length).toBe(0);
		expect(roles.length).toBe(0);
		expect(users.length).toBe(0);
	});

	test("a provisioning conflict maps to ORG_ALREADY_ONBOARDED", async () => {
		hostedPolicy();

		const original = CertificateService.initOrgCA;
		CertificateService.initOrgCA = async () => {
			throw new ConflictError("Organization CA already initialized");
		};
		try {
			await expect(
				OrgProvisioningService.provisionOrganization({
					org: { name: "Clash Org", slug: "clash-org" },
					adminUser: adminUser("owner@clash.test"),
					source: "hosted_ops",
				}),
			).rejects.toMatchObject({ code: "ORG_ALREADY_ONBOARDED", statusCode: 409 });
		} finally {
			CertificateService.initOrgCA = original;
		}

		const orgs = await (await DB.getInstance()).selectFrom("orgs").select("id").execute();
		expect(orgs.length).toBe(0);
	});

	test("provision accepts the org invite and assigns the hosted plan", async () => {
		hostedPolicy();
		const inviteCode = await InviteService.createOrgInvite("founder@acme.test");
		const invite = await InviteService.getOrgInviteByCode(inviteCode);

		const provisioned = await OrgProvisioningService.provisionOrganization({
			org: { name: "Invite Org", size: "1-10" },
			adminUser: adminUser("founder@acme.test"),
			source: "hosted_signup",
			inviteId: invite.id,
		});

		expect(provisioned.org_id).toBeTruthy();
		expect(provisioned.admin_role_id).toBeTruthy();
		expect(provisioned.generated_certificate_bundle).toBeTruthy();
		expect(provisioned.generated_certificate_bundle).not.toHaveProperty("member_key_pem");
		expect(JSON.stringify(provisioned.generated_certificate_bundle)).not.toContain("BEGIN PRIVATE KEY");
		expect(JSON.stringify(provisioned.generated_certificate_bundle)).not.toContain("BEGIN EC PRIVATE KEY");

		const accepted = await InviteService.getOrgInviteByCode(inviteCode);
		expect(accepted.is_accepted).toBe(true);

		const grant = await OrgFeatureGrantService.getGrant(provisioned.org_id);
		expect(grant?.plan).toBe("developer");
	});

	test("provisioning refuses a second org in single-org deployments", async () => {
		Object.assign(config, {
			ENVSYNC_EDITION: "oss",
			ENVSYNC_DEPLOYMENT_MODE: "selfhosted",
			ENVSYNC_SINGLE_ORG_MODE: "false",
		});
		EditionPolicyService.setTestOverrides({ edition: "oss", deployment_mode: "selfhosted" });
		await seedOrg({ orgName: "Existing", orgSlug: "existing" });

		await expect(
			OrgProvisioningService.assertProvisioningAllowed("selfhost_cli"),
		).rejects.toMatchObject({ code: "ORG_LIMIT_REACHED", statusCode: 409 });
	});
});

describe("PlatformOrgService.provision branches", () => {
	test("platform provision requires the platform token", async () => {
		hostedPolicy();
		(config as { ENVSYNC_PLATFORM_ADMIN_TOKEN?: string }).ENVSYNC_PLATFORM_ADMIN_TOKEN =
			"platform-token";

		let calls = 0;
		const original = PlatformOrgService.provision;
		PlatformOrgService.provision = async () => {
			calls += 1;
			throw new Error("provision must not run without the platform token");
		};
		try {
			const anonymous = await testRequest("/api/platform/organizations", {
				method: "POST",
				body: { mode: "fresh_tenant", organization_name: "Acme" },
			});
			expect(anonymous.status).toBe(401);
			expect((await anonymous.json()).code).toBe("PLATFORM_TOKEN_INVALID");

			const wrong = await testRequest("/api/platform/organizations", {
				method: "POST",
				headers: { "X-EnvSync-Platform-Token": "not-the-platform-token" },
				body: { mode: "fresh_tenant", organization_name: "Acme" },
			});
			expect(wrong.status).toBe(401);
			expect((await wrong.json()).code).toBe("PLATFORM_TOKEN_INVALID");
		} finally {
			PlatformOrgService.provision = original;
		}

		expect(calls).toBe(0);
		const orgs = await (await DB.getInstance()).selectFrom("orgs").select("id").execute();
		expect(orgs.length).toBe(0);
	});

	test("platform provisioning is refused on self-host", async () => {
		Object.assign(config, {
			ENVSYNC_EDITION: "enterprise",
			ENVSYNC_DEPLOYMENT_MODE: "selfhosted",
			ENVSYNC_SINGLE_ORG_MODE: "false",
		});
		EditionPolicyService.setTestOverrides({ edition: "enterprise", deployment_mode: "selfhosted" });
		(config as { ENVSYNC_PLATFORM_ADMIN_TOKEN?: string }).ENVSYNC_PLATFORM_ADMIN_TOKEN =
			"platform-token";

		const res = await testRequest("/api/platform/organizations", {
			method: "POST",
			headers: { "X-EnvSync-Platform-Token": "platform-token" },
			body: { mode: "fresh_tenant", organization_name: "Acme" },
		});
		expect(res.status).toBe(403);
		expect((await res.json()).code).toBe("ORG_GRANTS_HOSTED_ONLY");
	});

	test("platform provision validates its input", async () => {
		hostedPolicy();

		await expect(
			PlatformOrgService.provision({ mode: "fresh_tenant", organization_name: "   " }),
		).rejects.toMatchObject({ code: "OPS_ORG_NAME_REQUIRED" });

		await expect(
			PlatformOrgService.provision({
				mode: "bogus" as unknown as "fresh_tenant",
				organization_name: "Acme",
			}),
		).rejects.toMatchObject({ code: "OPS_BAD_MODE" });

		await expect(
			PlatformOrgService.provision({ mode: "existing_identity", organization_name: "Acme" }),
		).rejects.toMatchObject({ code: "OPS_USER_REQUIRED" });

		const seed = await seedOrg();
		const db = await DB.getInstance();
		const passwordless = await db
			.insertInto("users")
			.values({
				id: crypto.randomUUID(),
				email: "passwordless@x.y",
				org_id: seed.org.id,
				role_id: seed.roles.viewer.id,
				auth_service_id: null,
				full_name: "No IdP",
				is_active: true,
				created_at: new Date(),
				updated_at: new Date(),
			})
			.returning("id")
			.executeTakeFirstOrThrow();

		await expect(
			PlatformOrgService.provision({
				mode: "existing_identity",
				organization_name: "Acme",
				membership_user_id: passwordless.id,
			}),
		).rejects.toMatchObject({ code: "AUTH_NO_IDP" });
	});

	test("existing identity provisioning attaches a new org to the user", async () => {
		hostedPolicy();
		const seed = await seedOrg();

		const result = await PlatformOrgService.provision({
			mode: "existing_identity",
			organization_name: "Second Org",
			membership_user_id: seed.masterUser.id,
			plan: "plus",
			overlay_features: ["change_requests", "unknown_flag"],
			actor_email: "ops@hosted.test",
		});

		expect(result.mode).toBe("existing_identity");
		expect(result.org_name).toBe("Second Org");
		expect(result.auth_service_id).toBe(seed.masterUser.authServiceId);
		expect(result.overlay_features).toEqual(["change_requests"]);

		const db = await DB.getInstance();
		const memberships = await db
			.selectFrom("users")
			.select("org_id")
			.where("email", "=", seed.masterUser.email)
			.execute();
		expect(memberships.length).toBe(2);

		const grant = await OrgFeatureGrantService.getGrant(result.org_id);
		expect(grant?.plan).toBe("plus");
	});

	test("fresh tenant provisioning creates the admin and the grant", async () => {
		hostedPolicy();

		const result = await PlatformOrgService.provision({
			mode: "fresh_tenant",
			organization_name: "Fresh Co",
			admin_email: "Owner@Fresh.test",
			admin_full_name: "",
			plan: "developer",
			overlay_features: [],
		});

		expect(result.mode).toBe("fresh_tenant");
		expect(result.org_name).toBe("Fresh Co");
		expect(result.org_slug).toBeTruthy();
		expect(result.user_id).toBeTruthy();

		const db = await DB.getInstance();
		const admin = await db
			.selectFrom("users")
			.select(["email", "org_id"])
			.where("email", "=", "owner@fresh.test")
			.executeTakeFirst();
		expect(admin?.org_id).toBe(result.org_id);

		const grant = await OrgFeatureGrantService.getGrant(result.org_id);
		expect(grant?.plan).toBe("developer");

		// A fresh tenant for an existing admin email is refused instead of
		// silently reusing the identity.
		await expect(
			PlatformOrgService.provision({
				mode: "fresh_tenant",
				organization_name: "Fresh Again",
				admin_email: "owner@fresh.test",
			}),
		).rejects.toMatchObject({ code: "USER_EXISTS", statusCode: 409 });

		const orgs = await db.selectFrom("orgs").select("id").execute();
		expect(orgs.length).toBe(1);
	});
});
