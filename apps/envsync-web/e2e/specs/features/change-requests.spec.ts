import { expect, test } from "../../fixtures/test";
import { environmentNamed, storedValue } from "../../helpers/app-data";
import { uiPaths } from "../../helpers/paths";
import { createProject, fillNewKey, setProtected } from "../../helpers/project-flows";
import { dialog, submit, visit } from "../../helpers/ui";

const TITLE = "Add ";

test.describe("feature: change requests", () => {
	test("a protected environment changes only after someone approves", async ({ page, makeName }) => {
		const { id: projectId } = await createProject(page, makeName("UI_FEATURE_CR_APP"));
		await setProtected(page, projectId, "Production");
		const { id: envId } = await environmentNamed(projectId, "Production");
		const ask = async (key: string) => {
			await fillNewKey(page, { kind: "variables", projectId, env: "Production" }, key, "from a request");
			await dialog(page).getByRole("textbox", { name: "Why is this needed?" }).fill("A browser test asks.");
			await submit(page, "Request change");
			expect(await storedValue("variables", projectId, envId, key)).toBeUndefined();
			await visit(page, uiPaths.approvals(projectId), "Approvals");
			await page.getByText(TITLE + key).first().click();
			const request = page.getByRole("article", { name: TITLE + key });
			await expect(request).toBeVisible();
			return request;
		};

		const wanted = makeName("UI_CR_WANTED");
		await (await ask(wanted)).getByRole("button", { name: "Approve" }).click();
		await expect.poll(() => storedValue("variables", projectId, envId, wanted)).toBe("from a request");

		const refused = makeName("UI_CR_REFUSED");
		await (await ask(refused)).getByRole("button", { name: "Reject" }).click();
		await dialog(page).getByRole("textbox", { name: "Reason" }).fill("Not now.");
		await submit(page, "Reject");

		const withdrawn = makeName("UI_CR_WITHDRAWN");
		await (await ask(withdrawn)).getByRole("button", { name: "Cancel request" }).click();
		await expect(page.getByRole("button", { name: "Cancel request" })).toHaveCount(0);
		for (const key of [refused, withdrawn]) {
			expect(await storedValue("variables", projectId, envId, key)).toBeUndefined();
		}
	});

	test("writes a request by hand", async ({ page, makeName }) => {
		const { id: projectId } = await createProject(page, makeName("UI_FEATURE_CR_APP"));
		await setProtected(page, projectId, "Production");
		await visit(page, uiPaths.approvals(projectId), "Approvals");
		await page.getByRole("button", { name: "Create request" }).first().click();
		const form = dialog(page);
		await form.getByRole("radio", { name: "Write the changes" }).click();
		const title = makeName("UI_CR_BY_HAND");
		await form.getByRole("textbox", { name: "Title" }).fill(title);
		await form.getByRole("textbox", { name: "Why is this needed?" }).fill("A browser test asks.");
		await form.getByRole("textbox", { name: "Key" }).fill(makeName("UI_CR_KEY"));
		await form.getByRole("textbox", { name: "Value" }).fill("by hand");
		await submit(page, "Create request");
		await expect(page.getByText(title).first()).toBeVisible();
	});
});
