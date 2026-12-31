import { expect, test } from "@playwright/test";

import { getUiHarnessConfig } from "../../helpers/config";
import { visit } from "../../helpers/ui";

test.use({ storageState: { cookies: [], origins: [] } });

test.describe("sign-in page", () => {
	test("is where someone without a session ends up, once", async ({ page }) => {
		await visit(page, "/projects", "Sign in to EnvSync");
		await expect(page).toHaveURL(/\/login$/);
		await expect(page.getByRole("button", { name: "Use a passkey" })).toBeVisible();
	});

	test("hands an email address to the sign-in service", async ({ page }) => {
		const email = "someone@envsync.local";
		await visit(page, "/login");
		await page.getByRole("textbox", { name: "Email" }).fill("not an address");
		await page.getByRole("button", { name: "Continue", exact: true }).click();
		await expect(page.getByText("That doesn't look like an email address.")).toBeVisible();

		await page.getByRole("textbox", { name: "Email" }).fill(email);
		const sent = page.waitForRequest((request) => request.url().startsWith(getUiHarnessConfig().authUrl));
		await page.getByRole("button", { name: "Continue", exact: true }).click();
		expect(new URL((await sent).url()).searchParams.get("login_hint")).toBe(email);
	});

	test("explains a company sign-in that failed", async ({ page }) => {
		await visit(page, "/login?sso=failed", "Sign in with your company account");
		await expect(page.getByText("Your company's sign-in page didn't let you in. Try again.")).toBeVisible();
	});

	test("says when an organization has no company sign-in", async ({ page }) => {
		await visit(page, "/login");
		const button = page.getByRole("button", { name: "Use single sign-on" });
		test.skip(!(await button.isVisible()), "The open source edition has no single sign-on");
		await button.click();
		await page.getByRole("textbox", { name: "Organization slug" }).fill("no-such-company");
		await page.getByRole("button", { name: "Continue with SSO" }).click();
		await expect(page.getByText("No organization called no-such-company uses single sign-on.")).toBeVisible();
	});
});
