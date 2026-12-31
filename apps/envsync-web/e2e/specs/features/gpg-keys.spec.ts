import { expect, test } from "../../fixtures/test";
import { uiPaths } from "../../helpers/paths";
import { dialog, more, row, submit, visit } from "../../helpers/ui";

test.describe("feature: gpg keys", () => {
	test("generates a key, signs with it and deletes it", async ({ page, makeName }) => {
		const name = makeName("UI_GPG");
		await visit(page, uiPaths.gpgKeys, "GPG Keys");
		await page.getByRole("button", { name: "Generate key" }).first().click();
		await dialog(page).getByRole("textbox", { name: "Name" }).fill(name);
		await dialog(page).getByRole("textbox", { name: "Email" }).fill(`${name.toLowerCase()}@envsync.local`);
		await submit(page, "Generate");
		await expect(row(page, name)).toBeVisible();

		await more(page, name, "Sign data");
		await dialog(page).getByRole("textbox", { name: "Text" }).fill("signed by a test");
		await dialog(page).getByRole("button", { name: "Sign", exact: true }).click();
		await expect(dialog(page).getByText("BEGIN PGP")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(dialog(page)).toBeHidden();

		await more(page, name, "Delete");
		await submit(page, "Delete key");
		await expect(row(page, name)).toHaveCount(0);
	});
});
