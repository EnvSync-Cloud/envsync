import { expect, test } from "../../fixtures/test";
import { uiPaths } from "../../helpers/paths";
import { dialog, more, row, submit, visit } from "../../helpers/ui";

test.describe("feature: roles", () => {
	test("creates and deletes a role", async ({ page, makeName }) => {
		const name = makeName("UI_ROLE");
		await visit(page, uiPaths.roles, "Roles");
		await page.getByRole("button", { name: "New role" }).first().click();
		await dialog(page).getByRole("textbox", { name: "Name" }).fill(name);
		await submit(page, "Create role");
		await expect(row(page, name)).toBeVisible();
		await more(page, name, "Delete");
		await submit(page, "Delete role");
		await expect(row(page, name)).toHaveCount(0);
	});
});
