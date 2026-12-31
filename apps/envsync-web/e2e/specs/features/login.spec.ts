import { expect, test } from "@playwright/test";

import { getUiHarnessConfig } from "../../helpers/config";
import { gotoLanding } from "../../helpers/landing";

test.use({ storageState: { cookies: [], origins: [] } });

const SSO_ERROR = "We couldn't start SSO for that organization.";

test.describe("landing auth card", () => {
	test("is where someone without a session ends up", async ({ page }) => {
		await page.goto("/projects");
		await expect(page).toHaveURL(/\/auth\/?$/);
		await expect(page.getByRole("heading", { name: "Sign in to EnvSync" })).toBeVisible();
		await expect(page.getByTestId("auth-continue")).toBeVisible();
		await expect(page.getByTestId("auth-social-github")).toBeVisible();
		await expect(page.getByTestId("auth-social-google")).toBeVisible();
		await expect(page.getByTestId("auth-social-microsoft")).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Use a passkey" })).toHaveCount(0);
		await expect(page.getByRole("textbox", { name: "Email" })).toHaveCount(0);
	});

	test("Continue with EnvSync opens the sign-in service", async ({ page }) => {
		await gotoLanding(page, "/auth");
		const sent = page.waitForRequest((request) => request.url().startsWith(getUiHarnessConfig().authUrl));
		await page.getByTestId("auth-continue").click();
		await sent;
	});

	test("a failed SSO start stays on the auth card", async ({ page }) => {
		await gotoLanding(page, "/auth");
		await page.locator("#org-slug").fill("no-such-company");
		await page.getByTestId("auth-sso-submit").click();
		await expect(page.getByRole("alert").filter({ hasText: SSO_ERROR })).toBeVisible();
		await expect(page).toHaveURL(/\/auth\/?$/);
	});

	test("the dashboard /login address is not a sign-in form", async ({ page }) => {
		await page.goto("/login");
		await expect(page).toHaveURL(/\/auth\/?$/);
		await expect(page.getByTestId("auth-continue")).toBeVisible();
	});
});
