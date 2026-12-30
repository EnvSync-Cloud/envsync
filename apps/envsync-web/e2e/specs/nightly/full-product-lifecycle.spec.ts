import { test } from "../../fixtures/test";
import { seededProject } from "../../helpers/app-data";
import { corePages, enterprisePages } from "../../helpers/pages";
import { visit } from "../../helpers/ui";

test.describe("nightly: full product lifecycle", () => {
	test("opens every page in one session", async ({ page }) => {
		const { id } = await seededProject();
		for (const [path, title] of [...corePages(id), ...enterprisePages(id)]) await visit(page, path, title);
	});
});
