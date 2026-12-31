import { expect, test } from "../../fixtures/test";
import { uiPaths } from "../../helpers/paths";
import { dialog, more, row, submit, visit } from "../../helpers/ui";

test.describe("feature: certificates", () => {
	test("issues a certificate for a service and revokes it", async ({ page, makeName }) => {
		const name = `${makeName("ui-cert").toLowerCase().replaceAll("_", "-")}.internal`;
		await visit(page, uiPaths.certificates, "Certificates");
		await page.getByRole("button", { name: "Issue certificate" }).first().click();
		const form = dialog(page);
		await form.getByRole("radio", { name: "A service" }).click();
		await form.getByRole("textbox", { name: "Name", exact: true }).fill(name);
		const project = form.getByRole("combobox", { name: "Project" });
		if (await project.isVisible()) {
			await project.click();
			await page.getByRole("option").first().click();
		}
		await form.getByRole("button", { name: "Issue", exact: true }).click();

		const once = page.locator(".modal").filter({ hasText: "Save the private key now" });
		await expect(once.getByText("PRIVATE KEY").first()).toBeVisible();
		await once.getByRole("button", { name: "I've saved it" }).click();

		await more(page, name, "Revoke");
		await submit(page, "Revoke");
		await expect(row(page, name).getByText("Revoked")).toBeVisible();
	});
});
