import { expect, type Page } from "@playwright/test";

import { getUiHarnessConfig } from "./config";
import type { Person } from "./journey-data";

export async function gotoLanding(page: Page, path = "/") {
	const { landingUrl } = getUiHarnessConfig();
	await page.goto(new URL(path, landingUrl).toString(), { waitUntil: "domcontentloaded" });
}

/** Opens the auth card and asks for an email, which sends a code. */
export async function askForOrganization(page: Page, email: string) {
	await gotoLanding(page, "/auth");
	await expect(page.getByRole("heading", { name: "Sign in to EnvSync" })).toBeVisible();
	await page.getByTestId("auth-get-started").click();
	await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
	await page.locator("#email").fill(email);
	await page.getByRole("button", { name: "Send code" }).click();
	await expect(page.getByRole("heading", { name: "Enter the code" })).toBeVisible();
}

export async function acceptOrgInvite(page: Page, inviteUrl: string, organization: string, person: Person) {
	await page.goto(inviteUrl, { waitUntil: "domcontentloaded" });
	await expect(page.getByRole("heading", { name: "Complete organization setup" })).toBeVisible();
	await page.locator("#orgName").fill(organization);
	await page.locator("#companySize").click();
	await page.getByRole("option").first().click();
	await page.locator("#fullName").fill(person.fullName);
	await page.locator("#password").fill(person.password);
	await page.getByRole("button", { name: "Complete setup" }).click();
	await expect(page).toHaveURL(/\/onboard\/complete(?:\?|$)/);
	await expect(page.getByRole("heading", { name: /You.?re set/ })).toBeVisible();
}

/** A hosted invitation opens on the landing card. A self-hosted one opens in the dashboard. */
export async function acceptUserInvite(page: Page, inviteUrl: string, person: Person) {
	await page.goto(inviteUrl, { waitUntil: "domcontentloaded" });
	const landing = page.getByRole("heading", { name: "Join the team" });
	const dashboard = page.getByRole("heading", { name: "Join your team on EnvSync" });
	await expect(landing.or(dashboard)).toBeVisible();
	const joiningOnLanding = await landing.isVisible();
	const landingName = page.locator("#fullName");
	if (await landingName.isVisible()) await landingName.fill(person.fullName);
	else await page.getByRole("textbox", { name: "Your name" }).fill(person.fullName);
	const landingPassword = page.locator("#password");
	const settingPassword = await landingPassword.isVisible();
	if (settingPassword) await landingPassword.fill(person.password);
	else if (!joiningOnLanding) await page.getByRole("textbox", { name: "Password" }).fill(person.password);
	await page.getByRole("button", { name: /^Join/ }).click();
	// A new hosted account leaves the card for the one-time dashboard handoff.
	// An existing account, and self-host, stay put and end on "You're in".
	if (joiningOnLanding && settingPassword) {
		await expect(page).toHaveURL(/\/onboard\/complete(?:\?|$)/);
		await expect(page.getByRole("heading", { name: /You.?re set/ })).toBeVisible();
		return;
	}
	await expect(page.getByRole("heading", { name: /You.?re in/ })).toBeVisible();
}
