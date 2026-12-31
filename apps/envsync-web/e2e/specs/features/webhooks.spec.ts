import { expect, test } from "../../fixtures/test";
import { uiPaths } from "../../helpers/paths";
import { dialog, more, row, submit, visit } from "../../helpers/ui";

test.describe("feature: webhooks", () => {
	test("creates and deletes a webhook", async ({ page, makeName }) => {
		const name = makeName("UI_WEBHOOK");
		await visit(page, uiPaths.webhooks, "Webhooks");
		await page.getByRole("button", { name: "New webhook" }).first().click();
		const form = dialog(page);
		await form.getByRole("textbox", { name: "Name" }).fill(name);
		await form.getByRole("textbox", { name: "Address" }).fill("https://example.com/envsync-webhook");
		await form.getByRole("checkbox").first().click();
		await submit(page, "Create webhook");
		await expect(row(page, name)).toBeVisible();
		await more(page, name, "Delete");
		await submit(page, "Delete webhook");
		await expect(row(page, name)).toHaveCount(0);
	});
});
