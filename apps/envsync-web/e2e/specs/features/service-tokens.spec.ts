import { expect, test } from "../../fixtures/test";
import { askApi } from "../../helpers/api";
import { environmentsOf, seededProject } from "../../helpers/app-data";
import { uiPaths } from "../../helpers/paths";
import { choose, dialog, more, row, submit, visit } from "../../helpers/ui";

type Page = import("@playwright/test").Page;
type StoredToken = {
	name: string;
	permissions: { read: boolean; write: boolean };
	scopes: { env_type_id: string | null; path: string }[];
};

/** The value is shown once, so this reads it and says it is saved. */
async function readOnce(page: Page) {
	const shown = page.locator(".modal").filter({ hasText: "Copy your token now" });
	const token = (await shown.locator("code.once").textContent())!;
	expect(token).toMatch(/^esv_/);
	await shown.getByRole("button", { name: "I've saved it" }).click();
	await expect(shown).toBeHidden();
	await expect(page.getByText(token)).toHaveCount(0);
	return token;
}

const stored = async (projectId: string, name: string) =>
	(await askApi<StoredToken[]>(`/api/service_token?app_id=${projectId}`)).filter((token) => token.name === name);

test.describe("feature: service tokens", () => {
	test("creates, rotates and revokes a token", async ({ page, makeName }) => {
		const { id } = await seededProject();
		const name = makeName("UI_SERVICE_TOKEN");
		await visit(page, uiPaths.projectSettings(id), "Settings");
		await page.getByRole("button", { name: "Create token" }).first().click();
		await dialog(page).getByRole("textbox", { name: "Name" }).fill(name);
		await dialog(page).getByRole("textbox", { name: "Path" }).fill("/ci");
		await choose(page, "Environment", "All environments", dialog(page));
		await dialog(page).getByRole("button", { name: "Create token" }).click();
		const first = await readOnce(page);
		const [made] = await stored(id, name);
		expect(made).toMatchObject({
			permissions: { read: true, write: false },
			scopes: [{ env_type_id: null, path: "/ci" }],
		});

		await more(page, name, "Rotate");
		await dialog(page).locator("footer").getByRole("button", { name: "Rotate" }).click();
		expect(await readOnce(page)).not.toBe(first);
		// Both values work until the overlap is over.
		expect(await stored(id, name)).toHaveLength(2);

		await more(page, name, "Revoke old value");
		await submit(page, /Revoke/);
		await expect.poll(async () => (await stored(id, name)).length).toBe(1);
		await more(page, name, "Revoke");
		await submit(page, /Revoke/);
		await expect(row(page, name)).toHaveCount(0);
		expect(await stored(id, name)).toHaveLength(0);
	});

	test("creates a token that may write to one environment", async ({ page, makeName }) => {
		const { id } = await seededProject();
		const [env] = await environmentsOf(id);
		const name = makeName("UI_SERVICE_TOKEN_WRITE");
		await visit(page, uiPaths.projectSettings(id), "Settings");
		await page.getByRole("button", { name: "Create token" }).first().click();
		await dialog(page).getByRole("textbox", { name: "Name" }).fill(name);
		await choose(page, "Environment", env!.name, dialog(page));
		await dialog(page).getByRole("radio", { name: "Read and write" }).click();
		await dialog(page).getByRole("button", { name: "Create token" }).click();
		await readOnce(page);
		await expect(row(page, name).getByText("Read and write")).toBeVisible();
		const [made] = await stored(id, name);
		expect(made).toMatchObject({
			permissions: { read: true, write: true },
			scopes: [{ env_type_id: env!.id, path: "/" }],
		});
		await more(page, name, "Revoke");
		await submit(page, /Revoke/);
		await expect(row(page, name)).toHaveCount(0);
	});
});
