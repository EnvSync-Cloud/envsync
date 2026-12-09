import { afterEach, describe, expect, test } from "bun:test";

import { EditionPolicyService } from "@/services/edition-policy.service";

import { seedOrg } from "../helpers/db";
import { testRequest } from "../helpers/request";

const body = {
	org_name: "First Visit Org",
	admin_email: "owner@example.com",
	admin_password: "ChangeMe!1a",
};

afterEach(() => {
	EditionPolicyService.clearTestOverrides();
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
});
