import { expect, test } from "../../fixtures/test";
import { uiPaths } from "../../helpers/paths";
import { createTeam } from "../../helpers/project-flows";
import { choose, visit } from "../../helpers/ui";

test.describe("feature: activity", () => {
	test("shows what happened, and filters it", async ({ page, makeName }) => {
		const team = makeName("UI_AUDIT_TEAM");
		await createTeam(page, team);
		await visit(page, uiPaths.activity, "Activity");
		const main = page.getByRole("main");
		const search = page.getByLabel("Search activity");
		await search.fill(makeName("NOBODY_DID_THIS"));
		await expect(main.getByText("Nothing matches these filters")).toBeVisible();
		await search.fill(team);
		await expect(main.getByText(team).first()).toBeVisible();

		await choose(page, "Time", "Last 24 hours");
		await expect(page).toHaveURL(/time=/);
		await expect(main.getByText(team).first()).toBeVisible();
	});
});
