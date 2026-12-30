import { expect, test } from "../../fixtures/test";
import { getUiHarnessConfig } from "../../helpers/config";
import { uiPaths } from "../../helpers/paths";
import { dialog, submit, visit } from "../../helpers/ui";

test.describe("organization switcher", () => {
	// Which organization is open belongs to a session, so this one isn't shared.
	test("shows the current organization, and creates one only on hosted", async ({ credentialFactory, makeName }) => {
		const context = await credentialFactory("organizations", getUiHarnessConfig().roleCredentials.master);
		const page = await context.newPage();
		await visit(page, uiPaths.projects, "Projects");
		const menu = page.getByRole("button", { name: /, organization menu$/ });
		const first = (await menu.getAttribute("aria-label"))!.replace(/, organization menu$/, "");
		await menu.click();
		await expect(page.getByRole("menuitemcheckbox", { name: first, exact: true })).toBeVisible();

		const create = page.getByRole("menuitem", { name: "Create organization" });
		if (await create.isVisible()) {
			const second = makeName("Org");
			await create.click();
			await dialog(page).getByRole("textbox", { name: "Name" }).fill(second);
			await submit(page, "Create organization");
			await expect(menu).toHaveAccessibleName(`${second}, organization menu`);

			await menu.click();
			await page.getByRole("menuitemcheckbox", { name: `Switch to ${first}`, exact: true }).click();
			await expect(menu).toHaveAccessibleName(`${first}, organization menu`);
		}
		await context.close();
	});
});
