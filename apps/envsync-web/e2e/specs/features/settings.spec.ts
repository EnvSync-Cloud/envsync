import { expect, test } from "../../fixtures/test";
import { uiPaths } from "../../helpers/paths";
import { visit } from "../../helpers/ui";

test.describe("feature: settings", () => {
	test("shows account and organization settings", async ({ page }) => {
		await visit(page, uiPaths.account, "Account");
		for (const name of ["Profile", "Signing in", "My certificates", "Appearance"]) {
			await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
		}
		expect(await page.content()).not.toContain("PRIVATE KEY");

		await visit(page, uiPaths.organization, "Organization");
		await expect(page.getByRole("heading", { name: "Command line", exact: true })).toBeVisible();
	});
});
