import { expect, test } from "../../fixtures/test";
import { storedValue } from "../../helpers/app-data";
import { createKey, createProject, updateKey } from "../../helpers/project-flows";
import { compareSnapshots, openRecovery, pickTimeRange, rollBackToPrevious } from "../../helpers/recovery";

test.describe("feature: recovery", () => {
	for (const kind of ["variables", "secrets"] as const) {
		test(`compares and rolls back ${kind}`, async ({ page, makeName }) => {
			const { id: projectId } = await createProject(page, makeName("UI_RECOVERY_APP"));
			const place = { kind, projectId, env: "Development" };
			const key = makeName("UI_RECOVERY_KEY");
			const envId = await createKey(page, place, key, "V1");
			await updateKey(page, place, key, "V2");
			await updateKey(page, place, key, "V3");

			await openRecovery(page, projectId, "Development", kind);
			await compareSnapshots(page);
			await pickTimeRange(page);
			await rollBackToPrevious(page, "Development");
			expect(await storedValue(kind, projectId, envId, key)).toBe("V2");
		});
	}
});
