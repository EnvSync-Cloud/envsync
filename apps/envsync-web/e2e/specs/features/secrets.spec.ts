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

		// Start the read in the listener. Chromium drops a body that we ask for only after the
		// next document has loaded, and it never stored one for a preflight or a static file.
		const reads: Promise<{ url: string; body: string } | null>[] = [];
		const redirects: { url: string; location: string }[] = [];
		const collect = (response: Response) => {
			if (response.request().method() === "OPTIONS") return;
			const type = response.request().resourceType();
			if (type !== "document" && type !== "fetch" && type !== "xhr") return;

			const url = response.url();
			const status = response.status();
			if (status >= 300 && status < 400) {
				redirects.push({ url, location: response.headers()["location"] ?? "" });
				return;
			}
			if (status === 204 || status === 304) return;

			const pending = response.text().then(
				(body) => ({ url, body }),
				(error: unknown) => {
					// An aborted request from the page we just left has nothing to inspect.
					// The secrets document and its server functions still have to be read.
					if (droppedBody(error) && !holdsSecrets(url)) {
						console.warn(`[secrets] skipped a body Chromium had already dropped: ${url}`);
						return null;
					}
					if (droppedBody(error)) {
						const message = error instanceof Error ? error.message : String(error);
						throw new Error(`Could not read a secrets response (${url}): ${message}`, { cause: error });
					}
					throw error;
				},
			);
			reads.push(pending);
			void pending.catch(() => undefined);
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

			const bodies: { url: string; body: string }[] = [];
			let scanned = 0;
			while (scanned < reads.length) {
				const batch = reads.slice(scanned);
				scanned = reads.length;
				for (const captured of await Promise.all(batch)) {
					if (captured) bodies.push(captured);
				}
			}
			for (const { url, location } of redirects) expect(location, url).not.toContain(value);
			for (const { url, body } of bodies) expect(body, url).not.toContain(value);
			expect(bodies.some(({ body }) => body.includes(key))).toBe(true);
		} finally {
			page.off("response", collect);
		}

		await row(page, key).getByRole("button", { name: `Show the value of ${key}` }).click();
		await expect(row(page, key).getByText(value)).toBeVisible();
	});
});

/** Chromium says this when the body was a preflight, a redirect, or already discarded. */
function droppedBody(error: unknown) {
	const message = error instanceof Error ? error.message : String(error);
	return (
		message.includes("No data found for resource with given identifier") ||
		message.includes("Response body is unavailable")
	);
}

/** The secrets page and the server functions that fill it. Skipping these would hide a leak. */
function holdsSecrets(url: string) {
	let path = url;
	try {
		path = new URL(url).pathname;
	} catch {
		// A value that is not a URL is still judged from its text.
	}
	return path.includes("/_serverFn") || path.includes("/secrets");
}
