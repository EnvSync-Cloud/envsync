import { expect, test } from "../../fixtures/test";
import { VIEWPORT } from "../../helpers/config";
import { newPerson } from "../../helpers/journey-data";
import { acceptOrgInvite, askForOrganization } from "../../helpers/landing";
import { mailpit } from "../../helpers/mailpit";
import { uiPaths } from "../../helpers/paths";
import { visit } from "../../helpers/ui";

test("a new organization goes from the landing site to its first project", async ({
	browser,
	credentialFactory,
	makeName,
}) => {
	test.slow();
	const founder = newPerson("e2e-onboard", "EnvSync Founder");
	const organization = makeName("UI_JOURNEY_ORG");
	const outside = await browser.newContext({ viewport: VIEWPORT, storageState: { cookies: [], origins: [] } });
	const site = await outside.newPage();
	await askForOrganization(site, founder.email);
	const invite = await mailpit.waitForInviteLink(founder.email, "org");
	await acceptOrgInvite(site, invite.url, organization, founder);
	await site.getByRole("button", { name: "Sign in to get started" }).click();
	await expect(site).toHaveURL(/\/login/);
	await outside.close();

	const context = await credentialFactory(founder.storageKey, founder);
	const page = await context.newPage();
	await visit(page, uiPaths.projects);
	await expect(page.getByRole("button", { name: `${organization}, organization menu` })).toBeVisible();

	const name = makeName("ONBOARD_PROJECT");
	await page.goto(`${uiPaths.projects}?create=true`);
	await page.locator("html[data-ready]").waitFor();
	const form = page.locator(".modal");
	await form.getByRole("textbox", { name: "Name", exact: true }).fill(name);
	await form.getByRole("textbox", { name: "Description" }).fill("Made by the browser tests.");
	await form.locator("footer").getByRole("button", { name: "Create project" }).click();
	await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}/);
	await expect(page.getByText(name).first()).toBeVisible();
	const projectPath = new URL(page.url()).pathname;

	for (const [path, title] of [
		[`${projectPath}/variables`, "Variables"],
		[uiPaths.account, "Account"],
		[uiPaths.organization, "Organization"],
		[uiPaths.activity, "Activity"],
	] as const) {
		await visit(page, path, title);
	}
	await context.close();
});
