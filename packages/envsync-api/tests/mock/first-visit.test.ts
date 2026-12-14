import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { EditionPolicyService } from "@/services/edition-policy.service";
import { config } from "@/utils/env";

import { cleanupDB, getDB, seedOrg } from "../helpers/db";
import { testRequest } from "../helpers/request";

const body = {
	org_name: "First Visit Org",
	admin_email: "owner@example.com",
	admin_password: "ChangeMe!1a",
};

const originalSetupToken = (config as { ENVSYNC_SETUP_TOKEN?: string }).ENVSYNC_SETUP_TOKEN;

function setSetupToken(token?: string) {
	if (token === undefined) {
		delete (config as { ENVSYNC_SETUP_TOKEN?: string }).ENVSYNC_SETUP_TOKEN;
		return;
	}
	(config as { ENVSYNC_SETUP_TOKEN?: string }).ENVSYNC_SETUP_TOKEN = token;
}

beforeEach(async () => {
	await cleanupDB();
	setSetupToken(undefined);
});

afterEach(() => {
	EditionPolicyService.clearTestOverrides();
	if (originalSetupToken === undefined) {
		setSetupToken(undefined);
	} else {
		setSetupToken(originalSetupToken);
	}
});

describe("first-visit setup", () => {
	test("a self-hosted install that already has an organization rejects another first visit", async () => {
		EditionPolicyService.setTestOverrides({
			edition: "oss",
			deployment_mode: "selfhosted",
		});
		await seedOrg({ orgName: "Already there" });
		const status = await testRequest("/api/setup/first-visit");
		expect(status.status).toBe(200);
		expect((await status.json()).first_visit).toBe(false);

		const created = await testRequest("/api/setup/first-visit", { method: "POST", body });
		expect(created.status).toBe(409);
		expect((await created.json()).code).toBe("FIRST_VISIT_COMPLETE");
	});

	test("hosted installs do not open first-visit setup", async () => {
		EditionPolicyService.setTestOverrides({
			edition: "enterprise",
			deployment_mode: "hosted",
		});
		const status = await testRequest("/api/setup/first-visit");
		expect(status.status).toBe(200);
		expect((await status.json()).first_visit).toBe(false);
		const created = await testRequest("/api/setup/first-visit", { method: "POST", body });
		expect(created.status).toBe(403);
		expect((await created.json()).code).toBe("SETUP_SELFHOSTED_ONLY");
	});

	test("creates the first organization and then closes the setup path", async () => {
		EditionPolicyService.setTestOverrides({
			edition: "oss",
			deployment_mode: "selfhosted",
		});
		const before = await testRequest("/api/setup/first-visit");
		expect(before.status).toBe(200);
		const beforeBody = await before.json();
		expect(beforeBody.first_visit).toBe(true);
		expect(beforeBody.setup_token_required).toBe(false);

		const created = await testRequest("/api/setup/first-visit", { method: "POST", body });
		expect(created.status).toBe(201);
		const createdBody = await created.json();
		expect(createdBody.org_id).toBeTruthy();
		expect(createdBody.admin_user_id).toBeTruthy();
		expect(createdBody.source).toBe("selfhost_first_visit");
		expect(createdBody.first_org).toBe(true);

		const after = await testRequest("/api/setup/first-visit");
		expect((await after.json()).first_visit).toBe(false);

		const second = await testRequest("/api/setup/first-visit", { method: "POST", body });
		expect(second.status).toBe(409);
		expect((await second.json()).code).toBe("FIRST_VISIT_COMPLETE");
	});

	test("twenty simultaneous setup claims produce exactly one organization", async () => {
		EditionPolicyService.setTestOverrides({
			edition: "oss",
			deployment_mode: "selfhosted",
		});
		const results = await Promise.all(
			Array.from({ length: 20 }, () => testRequest("/api/setup/first-visit", { method: "POST", body })),
		);
		const succeeded = results.filter(result => result.status >= 200 && result.status < 300);
		const conflicts = results.filter(result => result.status === 409);
		expect(succeeded.length).toBe(1);
		expect(conflicts.length).toBe(19);

		const db = await getDB();
		const orgs = await db.selectFrom("orgs").select("id").execute();
		expect(orgs.length).toBe(1);
	});

	test("when a setup token is configured, missing and wrong tokens are refused", async () => {
		EditionPolicyService.setTestOverrides({
			edition: "oss",
			deployment_mode: "selfhosted",
		});
		const token = "es_setup_testtoken1234567890ab";
		setSetupToken(token);

		const missing = await testRequest("/api/setup/first-visit");
		expect(missing.status).toBe(401);
		expect((await missing.json()).code).toBe("SETUP_TOKEN_INVALID");

		const wrong = await testRequest("/api/setup/first-visit", {
			headers: { "X-EnvSync-Setup-Token": "es_setup_wrongtoken1234567890ab" },
		});
		expect(wrong.status).toBe(401);
		expect((await wrong.json()).code).toBe("SETUP_TOKEN_INVALID");

		const right = await testRequest("/api/setup/first-visit", {
			headers: { "X-EnvSync-Setup-Token": token },
		});
		expect(right.status).toBe(200);
		const rightBody = await right.json();
		expect(rightBody.first_visit).toBe(true);
		expect(rightBody.setup_token_required).toBe(true);

		const created = await testRequest("/api/setup/first-visit", {
			method: "POST",
			body,
			headers: { "X-EnvSync-Setup-Token": token },
		});
		expect(created.status).toBe(201);
	});
});
