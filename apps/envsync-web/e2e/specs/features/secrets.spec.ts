import { expect, test } from "../../fixtures/test";
import { captureDeliveredResponses } from "../../helpers/delivered-responses";
import { uiPaths } from "../../helpers/paths";
import { createKey, createProject, deleteKey, updateKey } from "../../helpers/project-flows";
import { heading, ready, row } from "../../helpers/ui";

test.describe("feature: secrets", () => {
	test("adds, changes and deletes a secret", async ({ page, makeName }) => {
		const { id: projectId } = await createProject(page, makeName("UI_FEATURE_SECRET_APP"));
		const place = { kind: "secrets", projectId, env: "Development" } as const;
		const key = makeName("UI_FEATURE_SECRET");
		await createKey(page, place, key, "first value");
		await updateKey(page, place, key, "second value");
		await deleteKey(page, place, key);
	});

	test("sends a value only when someone asks to see it", async ({ page, makeName }) => {
		const { id: projectId } = await createProject(page, makeName("UI_FEATURE_HIDDEN_APP"));
		const key = makeName("UI_FEATURE_HIDDEN");
		const value = `hidden-${makeName("VALUE")}`;
		const envId = await createKey(page, { kind: "secrets", projectId, env: "Development" }, key, value);
		const path = uiPaths.secrets(projectId, envId);

		// The first document is only the shell. The key arrives later, from the browser.
		const document = await page.request.get(path);
		expect(document.ok()).toBe(true);
		expect((await document.text()).includes(value), "the first document contained the secret value").toBe(false);

		// Pause every document, fetch, and XHR, including a direct API call, and read it
		// before Chromium drops the body. The reveal request stays outside this window.
		const capture = await captureDeliveredResponses(page);
		try {
			const navigation = await page.goto(path);
			expect(navigation, "the secrets document").toBeTruthy();
			expect((await navigation!.text()).includes(value), "the secrets document contained the secret value").toBe(
				false,
			);
			await ready(page);
			await expect(heading(page, "Secrets")).toBeVisible();
			await expect(row(page, key)).toBeVisible();
			await expect(page.getByText(value)).toHaveCount(0);

			const { bodies, redirects } = await capture.stop();
			for (const { url, location } of redirects) {
				expect(location.includes(value), `${url} redirect contained the secret value`).toBe(false);
			}
			for (const { url, body } of bodies) {
				expect(body.includes(value), `${url} contained the secret value`).toBe(false);
			}
			expect(bodies.some(({ body }) => body.includes(key))).toBe(true);
		} finally {
			await capture.stop();
		}

		await row(page, key).getByRole("button", { name: `Show the value of ${key}` }).click();
		await expect(row(page, key).getByText(value)).toBeVisible();
	});
});
