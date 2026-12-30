import { afterEach, describe, expect, test } from "bun:test";

import { orgInviteAcceptLink, userInviteAcceptLink } from "@/helpers/invite-links";
import { ForbiddenError } from "@/libs/errors";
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
	test("selfhosted user invites use dashboard URL", () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "selfhosted", edition: "oss" });
		Object.assign(config, {
			DASHBOARD_URL: "https://app.example.com",
			LANDING_PAGE_URL: "https://example.com",
		});
		expect(userInviteAcceptLink("tok123")).toBe(
			"https://app.example.com/onboarding/accept-user-invite/tok123",
		);
	});

	test("hosted user invites prefer landing URL", () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted", edition: "enterprise" });
		Object.assign(config, {
			DASHBOARD_URL: "https://app.example.com",
			LANDING_PAGE_URL: "https://example.com",
		});
		expect(userInviteAcceptLink("tok123")).toBe(
			"https://example.com/onboarding/accept-user-invite/tok123",
		);
	});

	test("hosted org invites use landing URL", () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted", edition: "enterprise" });
		Object.assign(config, {
			DASHBOARD_URL: "https://app.example.com",
			LANDING_PAGE_URL: "https://example.com/",
		});
		expect(orgInviteAcceptLink("code456")).toBe(
			"https://example.com/onboarding/accept-org-invite/code456",
		);
	});

	test("hosted org invites fall back to the dashboard when landing URL is empty", () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted", edition: "enterprise" });
		Object.assign(config, {
			DASHBOARD_URL: "https://app.example.com/",
			LANDING_PAGE_URL: "  ",
		});
		expect(orgInviteAcceptLink("code456")).toBe(
			"https://app.example.com/onboarding/accept-org-invite/code456",
		);
	});

	test.each(["oss", "enterprise"] as const)(
		"self-hosted %s org invites refuse instead of building a landing link",
		(edition) => {
			EditionPolicyService.setTestOverrides({ deployment_mode: "selfhosted", edition });
			Object.assign(config, {
				DASHBOARD_URL: "https://app.example.com",
				LANDING_PAGE_URL: "https://envsync.example",
			});
			let caught: unknown;
			try {
				orgInviteAcceptLink("code456");
			} catch (err) {
				caught = err;
			}
			expect(caught).toBeInstanceOf(ForbiddenError);
			if (!(caught instanceof ForbiddenError)) return;
			expect(caught.code).toBe("ORG_INVITE_LINK_HOSTED_ONLY");
			expect(caught.statusCode).toBe(403);
			expect(caught.message).not.toContain("envsync.example");
			expect(caught.message).not.toContain("code456");
			expect(caught.message).not.toContain("app.example.com");
		},
	);
});
