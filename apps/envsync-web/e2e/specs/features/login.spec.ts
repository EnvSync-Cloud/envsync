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
		await expect(page.getByRole("textbox", { name: "Email" })).toBeVisible();
		await expect(page.getByLabel("Password")).toBeVisible();
		await expect(page.getByTestId("auth-social-github").locator("svg")).toBeVisible();
		await expect(page.getByTestId("auth-social-google").locator("svg")).toBeVisible();
		await expect(page.getByTestId("auth-social-microsoft")).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Use a passkey" })).toHaveCount(0);
		await expect(page.getByTestId("auth-pairing-code")).toHaveCount(0);
		await expect(page.locator("#org-slug")).toHaveCount(0);
		await expect(page.getByRole("banner")).toHaveCount(0);
		await expect(page.getByRole("contentinfo")).toHaveCount(0);
	});

	test("password sign-in posts a PKCE challenge and does not open the identity UI", async ({ page }) => {
		await gotoLanding(page, "/auth");
		let challenge = "";
		await page.route("**/api/access/web/password", async (route) => {
			const body = route.request().postDataJSON() as { code_challenge?: string; code_challenge_method?: string };
			challenge = body.code_challenge ?? "";
			expect(body.code_challenge_method).toBe("S256");
			await route.fulfill({
				status: 501,
				contentType: "application/json",
				body: JSON.stringify({ code: "ATRIUM_PASSWORD_CODE_UNSUPPORTED", error: "Sign-in needs an Atrium endpoint." }),
			});
		});
		const atrium = page.waitForRequest((request) => request.url().startsWith(getUiHarnessConfig().authUrl), {
			timeout: 1500,
		}).then(() => true, () => false);
		await page.getByRole("textbox", { name: "Email" }).fill("ada@example.com");
		await page.getByLabel("Password").fill("correct-horse");
		await page.getByRole("button", { name: "Sign in" }).click();
		await expect(page.getByRole("alert")).toBeVisible();
		expect(challenge).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
		expect(await atrium).toBe(false);
		await expect(page).toHaveURL(/\/auth\/?$/);
	});

	test("SSO opens a slug step and a failed start stays on the auth card", async ({ page }) => {
		await gotoLanding(page, "/auth");
		await page.getByTestId("auth-sso").click();
		await page.locator("#org-slug").fill("no-such-company");
		await page.getByTestId("auth-sso-submit").click();
		await expect(page.getByRole("alert").filter({ hasText: SSO_ERROR })).toBeVisible();
		await page.getByTestId("auth-sso-back").click();
		await expect(page.getByRole("heading", { name: "Sign in to EnvSync" })).toBeVisible();
		await expect(page).toHaveURL(/\/auth\/?$/);
	});

	test("the dashboard /login address is not a separate sign-in form", async ({ page }) => {
		await page.goto("/login");
		await expect(page).toHaveURL(/\/auth\/?$/);
		await expect(page.getByRole("heading", { name: "Sign in to EnvSync" })).toBeVisible();
	});
});
