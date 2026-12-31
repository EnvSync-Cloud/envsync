import { expect, test } from "../../fixtures/test";
import { createProject, createTeam, grantTeamAccess } from "../../helpers/project-flows";
import { dialog, row } from "../../helpers/ui";

test.describe("feature: project access", () => {
	test("gives a team access to a project and takes it back", async ({ page, makeName }) => {
		const { id } = await createProject(page, makeName("UI_ACCESS_APP"));
		const team = makeName("UI_ACCESS_TEAM");
		await createTeam(page, team);
		await grantTeamAccess(page, id, team, "Editor");

		await row(page, team).getByRole("button", { name: /^Revoke/ }).click();
		await dialog(page).getByRole("button", { name: "Revoke" }).click();
		await expect(row(page, team)).toHaveCount(0);
	});
});
