import { expect, test } from "../../fixtures/test";
import { uiPaths } from "../../helpers/paths";
import { dialog, more, row, submit, visit } from "../../helpers/ui";

test.describe("feature: api keys", () => {
	test("creates a key, shows it once and deletes it", async ({ page, makeName }) => {
		const name = makeName("UI_API_KEY");
		await visit(page, uiPaths.apiKeys, "API Keys");
		await page.getByRole("button", { name: "Create API key" }).first().click();
		await dialog(page).getByRole("textbox", { name: "Name" }).fill(name);
		await dialog(page).getByRole("button", { name: "Create key" }).click();

		const shown = page.locator(".modal").filter({ hasText: "Copy your key now" });
		const key = (await shown.locator("code.once").textContent())!;
		expect(key.length).toBeGreaterThan(20);
		await shown.getByRole("button", { name: "I've saved it" }).click();
		await expect(row(page, name)).toBeVisible();
		await expect(page.getByText(key)).toHaveCount(0);

		await more(page, name, "Delete");
		await submit(page, "Delete key");
		await expect(row(page, name)).toHaveCount(0);
	});
});
