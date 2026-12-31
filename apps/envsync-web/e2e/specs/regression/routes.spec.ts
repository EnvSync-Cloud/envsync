import { expect, test } from "../../fixtures/test";
import { seededProject } from "../../helpers/app-data";
import { corePages } from "../../helpers/pages";
import { uiPaths } from "../../helpers/paths";
import { heading, visit } from "../../helpers/ui";

test.describe("route surface", () => {
	test("opens every page the core has", async ({ page }) => {
		const { id } = await seededProject();
		for (const [path, title] of corePages(id)) await visit(page, path, title);
		await visit(page, uiPaths.project(id), "Overview");
	});

	test("moves between pages from the sidebar without loading them again", async ({ page }) => {
		await visit(page, uiPaths.users, "Users");
		await page.evaluate(() => Object.assign(window, { stayed: true }));
		const nav = page.getByRole("navigation");
		for (const [name, path] of [
			["Teams", uiPaths.teams],
			["Roles", uiPaths.roles],
		] as const) {
			await nav.getByRole("link", { name, exact: true }).click();
			await expect(page).toHaveURL(new RegExp(`${path}$`));
			await expect(heading(page, name)).toBeVisible();
		}
		expect(await page.evaluate(() => "stayed" in window)).toBe(true);
	});

	test("says so when a page or a project isn't there", async ({ page }) => {
		const response = await page.goto("/definitely-not-a-real-page");
		expect(response?.status()).toBe(404);
		await expect(page.getByText("There's nothing at this address").first()).toBeVisible();
		await visit(page, uiPaths.project("00000000-0000-4000-8000-000000000000"));
		await expect(page.getByText("This project isn't here")).toBeVisible();
	});
});
