import { expect, test } from "../../fixtures/test";
import { uiPaths } from "../../helpers/paths";
import { createKey, createProject, deleteKey, updateKey } from "../../helpers/project-flows";
import { row, visit } from "../../helpers/ui";

test.describe("feature: secrets", () => {
	test("adds, changes and deletes a secret", async ({ page, makeName }) => {
		const { id: projectId } = await createProject(page, makeName("UI_FEATURE_SECRET_APP"));
		const place = { kind: "secrets", projectId, env: "Development" } as const;
		const key = makeName("UI_FEATURE_SECRET");
		await createKey(page, place, key, "first value");
		await updateKey(page, place, key, "second value");
		await deleteKey(page, place, key);
	});

	test("sends a value only when someone asks to see it", async ({ page, makeName }) => {
		const { id: projectId } = await createProject(page, makeName("UI_FEATURE_HIDDEN_APP"));
		const key = makeName("UI_FEATURE_HIDDEN");
		const value = `hidden-${makeName("VALUE")}`;
		const envId = await createKey(page, { kind: "secrets", projectId, env: "Development" }, key, value);

		const response = await page.request.get(uiPaths.secrets(projectId, envId));
		expect(await response.text()).toContain(key);
		expect(await response.text()).not.toContain(value);

		await visit(page, uiPaths.secrets(projectId, envId), "Secrets");
		await expect(page.getByText(value)).toHaveCount(0);
		await row(page, key).getByRole("button", { name: `Show the value of ${key}` }).click();
		await expect(row(page, key).getByText(value)).toBeVisible();
	});
});
