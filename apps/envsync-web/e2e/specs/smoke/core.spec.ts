import { expect, test } from "../../fixtures/test";
import { seededProject } from "../../helpers/app-data";
import { uiPaths } from "../../helpers/paths";
import { createKey, createProject, deleteKey, updateKey } from "../../helpers/project-flows";
import { visit } from "../../helpers/ui";

test.describe("UI smoke", () => {
	test("creates a project, changes a variable and a secret, and opens settings", async ({ page, makeName }) => {
		await visit(page, "/", "Projects");
		await expect(page).toHaveURL(/\/projects$/);

		const { id: projectId } = await createProject(page, makeName("UI_SMOKE_APP"));
		for (const kind of ["variables", "secrets"] as const) {
			const place = { kind, projectId, env: "Development" };
			const key = makeName(`UI_SMOKE_${kind.toUpperCase()}`);
			await createKey(page, place, key, "first");
			await updateKey(page, place, key, "second");
			await deleteKey(page, place, key);
		}

		await visit(page, uiPaths.certificates, "Certificates");
		await visit(page, uiPaths.account, "Account");
		await visit(page, uiPaths.organization, "Organization");
	});

	test("reuses the saved session and opens a seeded project", async ({ page }) => {
		const project = await seededProject();
		await visit(page, uiPaths.variables(project.id), "Variables");
		await expect(page.getByRole("button", { name: "Add variable" }).first()).toBeVisible();
	});
});
