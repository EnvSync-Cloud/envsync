import { test } from "../../fixtures/test";
import { seededProject } from "../../helpers/app-data";
import { enterprisePages } from "../../helpers/pages";
import { visit } from "../../helpers/ui";

/** An open source build leaves these out, so this fails when the wrong edition was built. Which plan sees which page: `src/lib/nav.test.ts`. */
test.describe("enterprise pages", () => {
	test("all of them open", async ({ page }) => {
		const { id } = await seededProject();
		for (const [path, title] of enterprisePages(id)) await visit(page, path, title);
	});
});
