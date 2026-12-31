import { expect, test } from "../../fixtures/test";
import { uiPaths } from "../../helpers/paths";
import { createProject, deleteProject, renameProject } from "../../helpers/project-flows";
import { visit } from "../../helpers/ui";

test.describe("feature: projects", () => {
	test("creates, renames and deletes a project", async ({ page, makeName }) => {
		const { id } = await createProject(page, makeName("UI_FEATURE_PROJECT"));
		const name = makeName("UI_FEATURE_RENAMED");
		await renameProject(page, id, name);
		await visit(page, uiPaths.projects, "Projects");
		await expect(page.getByText(name).first()).toBeVisible();
		await deleteProject(page, id, name);
		await expect(page.getByText(name)).toHaveCount(0);
	});
});
