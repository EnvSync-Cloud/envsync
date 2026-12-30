import { test } from "../../fixtures/test";
import { createKey, createProject, deleteKey, updateKey } from "../../helpers/project-flows";

test.describe("feature: variables", () => {
	test("adds, changes and deletes a variable", async ({ page, makeName }) => {
		const { id: projectId } = await createProject(page, makeName("UI_FEATURE_VAR_APP"));
		const place = { kind: "variables", projectId, env: "Development" } as const;
		const key = makeName("UI_FEATURE_VAR");
		await createKey(page, place, key, "first value");
		await updateKey(page, place, key, "second value");
		await deleteKey(page, place, key);
	});
});
