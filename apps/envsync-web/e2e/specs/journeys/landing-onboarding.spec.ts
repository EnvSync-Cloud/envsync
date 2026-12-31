import { expect, test } from "../../fixtures/test";
import { getUiHarnessConfig, VIEWPORT } from "../../helpers/config";
import { gotoLanding } from "../../helpers/landing";
import { mailpit } from "../../helpers/mailpit";
import { uiPaths } from "../../helpers/paths";
import { ready, visit } from "../../helpers/ui";

test("a new organization goes from the landing auth card to its first project", async ({
	browser,
	makeName,
}) => {
	test.slow();
	const config = getUiHarnessConfig();
	const email = `${makeName("e2e-onboard")}@${config.testEmailDomain}`;
	const organization = makeName("UI_JOURNEY_ORG");
	const outside = await browser.newContext({ viewport: VIEWPORT, storageState: { cookies: [], origins: [] } });
	const site = await outside.newPage();

	await gotoLanding(site, "/auth");
	await site.getByTestId("auth-get-started").click();
	await site.locator("#email").fill(email);
	await site.getByRole("button", { name: "Send code" }).click();
	const otp = await mailpit.waitForSignupOtp(email);
	await site.locator("#otp").fill(otp.code);
	await site.getByRole("button", { name: "Continue" }).click();
	await expect(site.getByRole("heading", { name: "Name your organization" })).toBeVisible();
	await site.locator("#orgName").fill(organization);
	await site.locator("#fullName").fill("EnvSync Founder");
	await site.getByRole("button", { name: "Continue" }).click();
	await site.waitForURL(/\/onboard\/complete/, { timeout: config.loginTimeoutMs });
	await site.getByRole("link", { name: "Go to my dashboard" }).click();
	await expect(site).toHaveURL(/\/projects$/);
	await ready(site);
	await expect(site.getByRole("button", { name: `${organization}, organization menu` })).toBeVisible();

	const name = makeName("ONBOARD_PROJECT");
	await site.goto(`${uiPaths.projects}?create=true`);
	await ready(site);
	const form = site.locator(".modal");
	await form.getByRole("textbox", { name: "Name", exact: true }).fill(name);
	await form.getByRole("textbox", { name: "Description" }).fill("Made by the browser tests.");
	await form.locator("footer").getByRole("button", { name: "Create project" }).click();
	await expect(site).toHaveURL(/\/projects\/[0-9a-f-]{36}/);
	await expect(site.getByText(name).first()).toBeVisible();
	const projectPath = new URL(site.url()).pathname;

	for (const [path, title] of [
		[`${projectPath}/variables`, "Variables"],
		[uiPaths.account, "Account"],
		[uiPaths.organization, "Organization"],
		[uiPaths.activity, "Activity"],
	] as const) {
		await visit(site, path, title);
	}
	await outside.close();
});
