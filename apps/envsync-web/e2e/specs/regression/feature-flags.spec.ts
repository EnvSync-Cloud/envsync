import { expect, test } from "../../fixtures/test";
import { uiPaths } from "../../helpers/paths";
import { visit } from "../../helpers/ui";

type Page = import("@playwright/test").Page;

async function expectNoFeatureFlags(page: Page) {
	await expect(page.getByRole("navigation").getByRole("link", { name: /feature flags/i })).toHaveCount(0);
	await page.keyboard.press("ControlOrMeta+k");
	const finder = page.getByRole("combobox", { name: "Search or jump to" });
	await finder.fill("Feature flags");
	await expect(page.getByRole("option", { name: "Feature flags", exact: true })).toHaveCount(0);
	await page.keyboard.press("Escape");
}

test.describe("feature flags are not a customer page", () => {
	test("an admin finds other pages, but not that one", async ({ page }) => {
		await visit(page, uiPaths.organization, "Organization");
		await expect(page.getByRole("navigation").getByRole("link", { name: "Account", exact: true })).toHaveCount(1);
		await expectNoFeatureFlags(page);
	});

	test("a viewer doesn't find it either", async ({ roleFactory }) => {
		const context = await roleFactory("viewer");
		const page = await context.newPage();
		await visit(page, uiPaths.account, "Account");
		await expectNoFeatureFlags(page);
		await context.close();
	});

	test("its address leads nowhere", async ({ page }) => {
		await page.goto("/settings/feature-flags");
		await expect(page.getByText("There's nothing at this address").first()).toBeVisible();
	});
});
