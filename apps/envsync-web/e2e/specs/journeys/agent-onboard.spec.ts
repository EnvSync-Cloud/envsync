import { expect, test } from "../../fixtures/test";

import { getUiHarnessConfig, uniqueName, VIEWPORT } from "../../helpers/config";
import { gotoLanding } from "../../helpers/landing";
import { mailpit } from "../../helpers/mailpit";

async function createOnboardSession(email?: string) {
	const { apiBaseUrl } = getUiHarnessConfig();
	const response = await fetch(`${apiBaseUrl}/api/onboard/sessions`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ email, client: "cli" }),
	});
	const body = (await response.json().catch(() => ({}))) as {
		session_id?: string;
		user_code?: string;
		browser_url?: string;
		error?: string;
		code?: string;
	};
	return { status: response.status, body };
}

test.describe("agent-driven onboard", () => {
	test("asks for a CLI session when sid is missing", async ({ browser }) => {
		const context = await browser.newContext({ viewport: VIEWPORT });
		const page = await context.newPage();
		try {
			await gotoLanding(page, "/onboard");
			await expect(page.getByText(/needs a session from/i)).toBeVisible();
			await expect(page.getByText("envsync onboard")).toBeVisible();
		} finally {
			await context.close().catch(() => undefined);
		}
	});

	test("prefills email and shows the pairing code", async ({ browser }) => {
		const created = await createOnboardSession("hint@example.com");
		expect(created.status).toBe(201);
		expect(created.body.session_id).toBeTruthy();

		const context = await browser.newContext({ viewport: VIEWPORT });
		const page = await context.newPage();
		try {
			await gotoLanding(page, `/onboard?sid=${created.body.session_id}&email=hint@example.com`);
			await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
			await expect(page.getByText(created.body.user_code ?? "")).toBeVisible();
			await expect(page.locator("#email")).toHaveValue("hint@example.com");
		} finally {
			await context.close().catch(() => undefined);
		}
	});

	test("new user: email, OTP, organization, then dashboard complete", async ({ browser }) => {
		const email = `${uniqueName("onboard")}@${getUiHarnessConfig().testEmailDomain}`;
		const created = await createOnboardSession(email);
		expect(created.status).toBe(201);
		const sessionId = created.body.session_id as string;

		const context = await browser.newContext({ viewport: VIEWPORT });
		const page = await context.newPage();
		try {
			await gotoLanding(page, `/onboard?sid=${sessionId}&email=${encodeURIComponent(email)}`);
			await expect(page.getByRole("button", { name: "Send code" })).toBeEnabled();
			await page.locator("#email").fill(email);
			await page.getByRole("button", { name: "Send code" }).click();
			await expect(page.getByLabel("6-digit code")).toBeVisible();

			const otp = await mailpit.waitForSignupOtp(email);
			await page.locator("#otp").fill(otp.code);
			await page.getByRole("button", { name: "Continue" }).click();

			await expect(page.getByLabel("Organization name")).toBeVisible();
			await page.locator("#org-name").fill(uniqueName("Onboard Org"));
			await page.locator("#full-name").fill("Ada Lovelace");
			await page.getByRole("button", { name: "Continue" }).click();

			await page.waitForURL(/\/onboard\/complete/, { timeout: getUiHarnessConfig().loginTimeoutMs });
		} finally {
			await context.close().catch(() => undefined);
		}
	});

	test("existing /onboarding invite form still loads", async ({ browser }) => {
		const context = await browser.newContext({ viewport: VIEWPORT });
		const page = await context.newPage();
		try {
			await gotoLanding(page, "/onboarding");
			await expect(page.getByRole("heading", { name: "Start your EnvSync journey" })).toBeVisible();
			await expect(page.locator("#email")).toBeVisible();
		} finally {
			await context.close().catch(() => undefined);
		}
	});
});
