import { expect, test } from "../../fixtures/test";
import { seededProject } from "../../helpers/app-data";
import { uiPaths } from "../../helpers/paths";
import { visit } from "../../helpers/ui";

test.describe("permissions: viewer restrictions", () => {
	test("a viewer sees people but can't change them", async ({ roleFactory }) => {
		const context = await roleFactory("viewer");
		const page = await context.newPage();
		await visit(page, uiPaths.teams, "Teams");
		await expect(page.getByRole("button", { name: "New team" })).toHaveCount(0);
		await visit(page, uiPaths.users, "Users");
		await expect(page.getByRole("button", { name: "Invite someone" })).toHaveCount(0);
		await context.close();
	});

	test("a viewer can't add keys", async ({ roleFactory }) => {
		const { id } = await seededProject();
		const context = await roleFactory("viewer");
		const page = await context.newPage();
		await visit(page, uiPaths.variables(id), "Variables");
		await expect(page.getByRole("button", { name: "Add variable" })).toHaveCount(0);
		await context.close();
	});
});
