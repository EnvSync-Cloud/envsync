import { expect, test } from "../../fixtures/test";
import { createRoleContext, isSignedIn } from "../../helpers/auth";
import { getUiHarnessConfig } from "../../helpers/config";
import { uiPaths } from "../../helpers/paths";
import { heading, visit } from "../../helpers/ui";

test.describe("full auth cycle", () => {
	// Its own session, because signing out ends it for every test that shares it.
	test("signs out, and the old session is gone", async ({ browser, credentialFactory }) => {
		process.env.ENVSYNC_UI_REQUIRE_FRESH_LOGIN = "1";
		const context = await credentialFactory("sign-out", getUiHarnessConfig().roleCredentials.master);
		delete process.env.ENVSYNC_UI_REQUIRE_FRESH_LOGIN;
		const page = await context.newPage();
		const before = await context.storageState();
		await visit(page, uiPaths.projects, "Projects");
		await page.getByRole("button", { name: /, your menu$/ }).click();
		await page.getByRole("menuitem", { name: "Sign out" }).click();
		await page.waitForURL((url) => !url.pathname.startsWith("/projects"));
		expect(await isSignedIn(context)).toBe(false);

		// The cookie alone is worth nothing once the server has forgotten the session.
		const copy = await browser.newContext({ storageState: before });
		expect(await isSignedIn(copy)).toBe(false);
		await copy.close();
		await context.close();
	});

	test("a viewer signs in and sees the projects", async ({ browser }) => {
		const context = await createRoleContext(browser, "viewer");
		const page = await context.newPage();
		await visit(page, uiPaths.projects);
		await expect(heading(page, "Projects")).toBeVisible();
		await context.close();
	});
});
