import { expect, test } from "../../fixtures/test";
import { storedValue } from "../../helpers/app-data";
import { createKey, createProject, deleteKey, updateKey } from "../../helpers/project-flows";
import { compareSnapshots, openRecovery, rollBackToPrevious } from "../../helpers/recovery";

test.describe("nightly: destructive recovery", () => {
	test("brings back a deleted variable", async ({ page, makeName }) => {
		const { id: projectId } = await createProject(page, makeName("UI_NIGHTLY_APP"));
		const variables = { kind: "variables", projectId, env: "Development" } as const;
		const key = makeName("UI_NIGHTLY_VAR");
		const envId = await createKey(page, variables, key, "VALUE_V1");
		await updateKey(page, variables, key, "VALUE_V2");
		await updateKey(page, variables, key, "VALUE_V3");
		await deleteKey(page, variables, key);

		const secrets = { ...variables, kind: "secrets" } as const;
		const secret = makeName("UI_NIGHTLY_SECRET");
		await createKey(page, secrets, secret, "SECRET_V1");
		await deleteKey(page, secrets, secret);

		await openRecovery(page, projectId, "Development", "variables");
		await compareSnapshots(page);
		await rollBackToPrevious(page, "Development");
		expect(await storedValue("variables", projectId, envId, key)).toBe("VALUE_V3");
	});
});
