import type { Response } from "@playwright/test";

import { expect, test } from "../../fixtures/test";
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
		expect(await document.text()).not.toContain(value);

		const seen: Response[] = [];
		const collect = (response: Response) => {
			seen.push(response);
		};
		page.on("response", collect);
		try {
			const navigation = await page.goto(path);
			expect(navigation, "the secrets document").toBeTruthy();
			expect(await navigation!.text()).not.toContain(value);
			await ready(page);
			await expect(heading(page, "Secrets")).toBeVisible();
			await expect(row(page, key)).toBeVisible();
			await expect(page.getByText(value)).toHaveCount(0);

			const bodies: string[] = [];
			let scanned = 0;
			while (scanned < seen.length) {
				const batch = seen.slice(scanned);
				scanned = seen.length;
				for (const response of batch) {
					const status = response.status();
					if (status >= 300 && status < 400) {
						expect(response.headers()["location"] ?? "", response.url()).not.toContain(value);
						continue;
					}
					if (status === 204 || status === 304) {
						continue;
					}
					const body = await response.text();
					expect(body, response.url()).not.toContain(value);
					bodies.push(body);
				}
			}
			expect(bodies.some((body) => body.includes(key))).toBe(true);
		} finally {
			page.off("response", collect);
		}

		await row(page, key).getByRole("button", { name: `Show the value of ${key}` }).click();
		await expect(row(page, key).getByText(value)).toBeVisible();
	});
});
