import { expect, test } from "../../fixtures/test";

/**
 * AC-1 screenshot of the signed-in nav is manual.
 * This spec checks the nav and command palette omit Feature flags, that
 * /org/feature-flags is the existing not-found page, and that a signed-in
 * user still loads the dashboard with GET /api/product_tour.
 * GET /api/feature_flag's JSON shape is covered by feature-flags.test.ts
 * because the dashboard does not call that read.
 */

async function expectFeatureFlagsAbsent(page: import("@playwright/test").Page) {
	await expect(page.getByTestId("shell-nav-feature-flags")).toHaveCount(0);
	await page.evaluate(() => localStorage.removeItem("envsync-cmdk-recent"));
	await page.keyboard.press("ControlOrMeta+k");
	const dialog = page.getByRole("dialog");
	await expect(dialog).toBeVisible();
	await dialog.getByPlaceholder("Search projects, users, teams, keys...").fill("Feature flags");
	await expect(dialog.getByText("Feature flags", { exact: true })).toHaveCount(0);
	await page.keyboard.press("Escape");
}

test.describe("feature flags are not a customer page", () => {
	test("org admin nav and command palette omit Feature flags and keep other Admin items", async ({ page }) => {
		await page.goto("/org", { waitUntil: "domcontentloaded" });
		await expect(page.getByTestId("shell-nav-audit")).toHaveCount(1);
		await expect(page.getByTestId("shell-nav-settings")).toHaveCount(1);
		await expect(page.getByTestId("shell-nav-organisation")).toHaveCount(1);
		await expect(page.getByTestId("shell-nav-preferences")).toHaveCount(1);
		await expectFeatureFlagsAbsent(page);
	});

	test("viewer nav and command palette omit Feature flags", async ({ roleFactory }) => {
		const context = await roleFactory("viewer");
		const page = await context.newPage();
		try {
			await page.goto("/settings", { waitUntil: "domcontentloaded" });
			await expect(page.getByTestId("shell-nav-settings")).toHaveCount(1);
			await expectFeatureFlagsAbsent(page);
		} finally {
			await context.close();
		}
	});

	test("/org/feature-flags renders the existing not-found page", async ({ page }) => {
		await page.goto("/org/feature-flags", { waitUntil: "domcontentloaded" });
		await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
		await expect(page.getByRole("heading", { name: "Feature flags" })).toHaveCount(0);
		await expect(page.getByText("404").first()).toBeVisible();
	});

	test("a signed-in user still loads the dashboard and product tour", async ({ page }) => {
		const tourPromise = page.waitForResponse(
			(response) => response.url().includes("/api/product_tour") && response.request().method() === "GET",
		);
		await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
		await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
		const tour = await tourPromise;
		expect(tour.status()).toBe(200);
		const body = (await tour.json()) as { enabled?: unknown };
		expect(typeof body.enabled).toBe("boolean");
	});
});
