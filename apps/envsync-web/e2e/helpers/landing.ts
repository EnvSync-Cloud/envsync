import { expect, type Page } from "@playwright/test";

import { getUiHarnessConfig } from "./config";

export async function gotoLanding(page: Page, path = "/") {
	const { landingUrl } = getUiHarnessConfig();
	await page.goto(new URL(path, landingUrl).toString(), { waitUntil: "domcontentloaded" });
}

/**
 * Register path in the unified auth card: open `/auth`, press "Get started" to
 * create an onboard session, then submit the email on the next step so the
 * server sends the OTP. The old /onboarding form is gone (it redirects to
 * /auth), so the helper no longer waits for the "Welcome to EnvSync!" heading.
 */
export async function submitLandingOrgInvite(page: Page, email: string) {
	await gotoLanding(page, "/auth");
	await expect(page.getByRole("heading", { name: "Sign in to EnvSync" })).toBeVisible();
	await page.getByTestId("auth-get-started").click();
	await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
	await page.locator("#email").fill(email);
	await page.getByRole("button", { name: "Send code" }).click();
	await expect(page.getByRole("heading", { name: "Enter the code" })).toBeVisible();
}

export async function acceptOrgInvite(
	page: Page,
	inviteUrl: string,
	input: {
		orgName: string;
		companySize: string;
		website: string;
		fullName: string;
		password: string;
	},
) {
	await page.goto(inviteUrl, { waitUntil: "domcontentloaded" });
	// Unified card headings are sentence case now.
	await expect(page.getByRole("heading", { name: "Complete organization setup" })).toBeVisible();
	await page.locator("#orgName").fill(input.orgName);
	await page.getByRole("combobox").first().click();
	await page.getByRole("option", { name: input.companySize }).click();
	await page.locator("#website").fill(input.website);
	await page.locator("#fullName").fill(input.fullName);
	await page.locator("#password").fill(input.password);
	await page.getByRole("button", { name: "Complete setup" }).click();
	// The invite-done card titles "You're in" and forwards to the dashboard
	// via createWebLogin(). The certificate copy text is lower case now.
	await expect(page.getByRole("heading", { name: /You.?re in/i })).toBeVisible();
	await expect(page.getByText(/system-generated certificates/i)).toBeVisible();
}

export async function acceptUserInvite(
	page: Page,
	inviteUrl: string,
	input: {
		fullName: string;
		password: string;
	},
) {
	await page.goto(inviteUrl, { waitUntil: "domcontentloaded" });
	await expect(page.getByRole("heading", { name: "Join the team" })).toBeVisible();
	await page.locator("#fullName").fill(input.fullName);
	await page.locator("#password").fill(input.password);
	await page.getByRole("button", { name: "Join organization" }).click();
	await expect(page.getByRole("heading", { name: /You.?re in/i })).toBeVisible();
	await expect(page.getByText(/system-generated certificates/i)).toBeVisible();
}

export async function clickStartWorking(page: Page) {
	const candidates = [
		page.getByRole("button", { name: /Sign in to get started/i }),
		page.getByRole("button", { name: /Opening dashboard/i }),
		page.getByRole("button", { name: /Try sign-in again/i }),
	];

	for (const button of candidates) {
		if (await button.isVisible().catch(() => false)) {
			await button.click();
			return;
		}
	}

	throw new Error("Unable to find handoff button on invite-done screen");
}
