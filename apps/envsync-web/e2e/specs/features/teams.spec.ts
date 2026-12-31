import { expect, test } from "../../fixtures/test";
import { createTeam } from "../../helpers/project-flows";
import { dialog, more, row, submit } from "../../helpers/ui";

test.describe("feature: teams", () => {
	test("creates, renames and deletes a team", async ({ page, makeName }) => {
		const name = makeName("UI_TEAM");
		const renamed = makeName("UI_TEAM_EDITED");
		await createTeam(page, name);
		await more(page, name, "Edit");
		await dialog(page).getByRole("textbox", { name: "Name", exact: true }).fill(renamed);
		await submit(page, "Save");
		await expect(row(page, renamed)).toBeVisible();
		await more(page, renamed, "Delete");
		await submit(page, "Delete team");
		await expect(row(page, renamed)).toHaveCount(0);
	});
});
