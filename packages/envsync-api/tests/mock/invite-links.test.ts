import { afterEach, describe, expect, test } from "bun:test";

import { orgInviteAcceptLink, userInviteAcceptLink } from "@/helpers/invite-links";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { config } from "@/utils/env";

const original = {
	DASHBOARD_URL: config.DASHBOARD_URL,
	LANDING_PAGE_URL: config.LANDING_PAGE_URL,
};

afterEach(() => {
	EditionPolicyService.clearTestOverrides();
	Object.assign(config, original);
});

describe("invite-links", () => {
	test("selfhosted user invites use dashboard /accept-invite/:code route", () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "selfhosted", edition: "oss" });
		Object.assign(config, {
			DASHBOARD_URL: "https://app.example.com",
			LANDING_PAGE_URL: "https://example.com",
		});
		// Self-host dashboard owns the accept page; landing is not deployed in that mode.
		expect(userInviteAcceptLink("tok123")).toBe(
			"https://app.example.com/accept-invite/tok123",
		);
	});

	test("hosted user invites prefer landing URL with /auth query", () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted", edition: "enterprise" });
		Object.assign(config, {
			DASHBOARD_URL: "https://app.example.com",
			LANDING_PAGE_URL: "https://example.com",
		});
		expect(userInviteAcceptLink("tok123")).toBe(
			"https://example.com/auth?invite_code=tok123",
		);
	});

	test("hosted org invites use landing URL with /auth query", () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted", edition: "enterprise" });
		Object.assign(config, {
			DASHBOARD_URL: "https://app.example.com",
			LANDING_PAGE_URL: "https://example.com/",
		});
		expect(orgInviteAcceptLink("code456")).toBe(
			"https://example.com/auth?invite_code=code456",
		);
	});

	test("invite tokens are URL-encoded in the query", () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted", edition: "enterprise" });
		Object.assign(config, {
			DASHBOARD_URL: "https://app.example.com",
			LANDING_PAGE_URL: "https://example.com",
		});
		expect(orgInviteAcceptLink("c o/de?x")).toBe(
			"https://example.com/auth?invite_code=c%20o%2Fde%3Fx",
		);
	});
});
