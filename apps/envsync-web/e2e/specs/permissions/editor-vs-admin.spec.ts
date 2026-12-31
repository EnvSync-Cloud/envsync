import { expect, test } from "../../fixtures/test";
import { uiPaths } from "../../helpers/paths";
import { visit } from "../../helpers/ui";

test.describe("permissions: editor vs admin", () => {
	test("both see teams, and only an admin manages them and the organization", async ({ roleFactory }) => {
		const editor = await roleFactory("editor");
		const admin = await roleFactory("admin");
		const editorPage = await editor.newPage();
		const adminPage = await admin.newPage();
		const create = { name: "New team" };

		await visit(editorPage, uiPaths.teams, "Teams");
		await expect(editorPage.getByRole("button", create)).toHaveCount(0);
		await visit(editorPage, uiPaths.organization, "Organization");
		await expect(editorPage.getByText("Organization settings are for Org Admins.")).toBeVisible();

		await visit(adminPage, uiPaths.teams, "Teams");
		await expect(adminPage.getByRole("button", create).first()).toBeVisible();
		await visit(adminPage, uiPaths.organization, "Organization");
		await expect(adminPage.getByRole("textbox", { name: "Name", exact: true })).toBeVisible();
		await editor.close();
		await admin.close();
	});
});
