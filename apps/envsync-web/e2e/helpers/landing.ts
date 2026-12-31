import { expect, type Page } from "@playwright/test";

import { getUiHarnessConfig } from "./config";
import type { Person } from "./journey-data";

export async function gotoLanding(page: Page, path = "/") {
	const { landingUrl } = getUiHarnessConfig();
	await page.goto(new URL(path, landingUrl).toString(), { waitUntil: "networkidle" });
}

export async function askForOrganization(page: Page, email: string) {
	await gotoLanding(page, "/onboarding");
	await expect(page.getByRole("heading", { name: "Start your EnvSync journey" })).toBeVisible();
	const form = page.locator("#onboarding-form");
	await form.getByLabel("Email").fill(email);
	await form.getByRole("button", { name: "Get started" }).click();
	await expect(form.getByRole("heading", { name: "Welcome to EnvSync!" })).toBeVisible();
}

export async function acceptOrgInvite(page: Page, inviteUrl: string, organization: string, person: Person) {
	await page.goto(inviteUrl, { waitUntil: "networkidle" });
	await expect(page.getByRole("heading", { name: "Complete organization setup" })).toBeVisible();
	await page.getByLabel("Organization name").fill(organization);
	await page.locator("#companySize").click();
	await page.getByRole("option").first().click();
	await page.getByLabel("Full name").fill(person.fullName);
	await page.locator("input[type=password]").fill(person.password);
	await page.getByRole("button", { name: "Complete setup" }).click();
	await expect(page.getByRole("heading", { name: "Welcome to EnvSync!" })).toBeVisible();
}

/** A hosted invitation opens on the landing site, a self-hosted one in the dashboard. */
export async function acceptUserInvite(page: Page, inviteUrl: string, person: Person) {
	await page.goto(inviteUrl, { waitUntil: "networkidle" });
	await page.getByLabel("Full name").fill(person.fullName);
	await page.locator("input[type=password]").fill(person.password);
	await page.getByRole("button", { name: /^Join/ }).click();
	await expect(page.getByRole("heading", { name: /Welcome to the team!|You’re in|You're in/ })).toBeVisible();
}
