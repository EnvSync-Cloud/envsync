import { expect, test } from "../../fixtures/test";
import { environmentsOf } from "../../helpers/app-data";
import { createEnvironment, createProject, deleteEnvironment, setProtected } from "../../helpers/project-flows";

test.describe("feature: environments", () => {
	test("adds and deletes an environment, and protects another", async ({ page, makeName }) => {
		const { id } = await createProject(page, makeName("UI_FEATURE_ENV_APP"));
		const name = makeName("Sandbox");
		await createEnvironment(page, id, name);
		await setProtected(page, id, "Staging", true);
		await setProtected(page, id, "Staging", false);
		await setProtected(page, id, "Production", true);
		await deleteEnvironment(page, id, name);
		expect((await environmentsOf(id)).map((env) => env.name).sort()).toEqual(["Development", "Production", "Staging"]);
	});
});
