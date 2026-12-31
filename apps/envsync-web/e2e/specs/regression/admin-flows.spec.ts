import { expect, test } from "../../fixtures/test";
import { uiPaths } from "../../helpers/paths";
import { dialog, visit } from "../../helpers/ui";

test.describe("admin surfaces", () => {
	const dialogs = [
		{ path: uiPaths.apiKeys, page: "API Keys", button: "Create API key", title: "Create API key" },
		{ path: uiPaths.teams, page: "Teams", button: "New team", title: "New team" },
		{ path: uiPaths.roles, page: "Roles", button: "New role", title: "New role" },
		{ path: uiPaths.webhooks, page: "Webhooks", button: "New webhook", title: "New webhook" },
		{ path: uiPaths.users, page: "Users", button: "Invite someone", title: /^Invite someone to / },
		{ path: uiPaths.certificates, page: "Certificates", button: "Issue certificate", title: "Issue certificate" },
	];
	for (const { path, page: name, button, title } of dialogs) {
		test(`opens and leaves the dialog on ${name}`, async ({ page }) => {
			await visit(page, path, name);
			await page.getByRole("button", { name: button }).first().click();
			await expect(dialog(page).getByRole("heading", { name: title })).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(dialog(page)).toBeHidden();
		});
	}
});
