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
	test("opening /auth without a sid shows the sign-in card", async ({ browser }) => {
		// The old `/onboard` entry has been removed; it now 301s to `/auth`,
		// which renders the unified sign-in card. A CLI pairing session is
		// created out-of-band by `envsync onboard` and threaded via `?sid=`.
		const context = await browser.newContext({ viewport: VIEWPORT });
		const page = await context.newPage();
		try {
			await gotoLanding(page, "/auth");
			await expect(page.getByRole("heading", { name: "Sign in to EnvSync" })).toBeVisible();
			await expect(page.getByTestId("auth-get-started")).toBeVisible();
		} finally {
			await context.close().catch(() => undefined);
		}
	});

	test("opening /auth with ?sid prefills email and shows the CLI pairing code", async ({ browser }) => {
		const created = await createOnboardSession("hint@example.com");
		expect(created.status).toBe(201);
		expect(created.body.session_id).toBeTruthy();

		const context = await browser.newContext({ viewport: VIEWPORT });
		const page = await context.newPage();
		try {
			await gotoLanding(page, `/auth?sid=${created.body.session_id}&email=hint@example.com`);
			// Per the AuthCard initial-step rule: with `sid` and no invite/ticket we
			// land directly on the email step so the pairing code + email form are
			// visible without the user first pressing "Get started".
			await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
			await expect(page.getByTestId("auth-pairing-code")).toHaveText(
				created.body.user_code ?? "",
			);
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
			await gotoLanding(page, `/auth?sid=${sessionId}&email=${encodeURIComponent(email)}`);
			// /auth?sid=… opens the email step directly (see AuthCard initial step).
			await expect(page.getByRole("button", { name: "Send code" })).toBeEnabled();
			await page.locator("#email").fill(email);
			await page.getByRole("button", { name: "Send code" }).click();
			await expect(page.getByRole("heading", { name: "Enter the code" })).toBeVisible();
			await expect(page.locator("#otp")).toBeVisible();

			const otp = await mailpit.waitForSignupOtp(email);
			await page.locator("#otp").fill(otp.code);
			await page.getByRole("button", { name: "Continue" }).click();

			// Field IDs on the org step match the ones AuthCard renders (`#orgName`,
			// `#fullName`) — the legacy spec was still asserting `#org-name` and
			// `#full-name`, which never existed on the unified card.
			await expect(page.getByRole("heading", { name: "Name your organization" })).toBeVisible();
			await page.locator("#orgName").fill(uniqueName("Onboard Org"));
			await page.locator("#fullName").fill("Ada Lovelace");
			await page.getByRole("button", { name: "Continue" }).click();

			await page.waitForURL(/\/onboard\/complete/, { timeout: getUiHarnessConfig().loginTimeoutMs });
		} finally {
			await context.close().catch(() => undefined);
		}
	});

	test("legacy /onboarding entry redirects to the unified auth card", async ({ browser }) => {
		// The old marketing `/onboarding` form is gone; `legacy-paths.ts` 301s
		// the two legacy entries to `/auth`. Guard the redirect so a stale
		// bookmark still lands on a sign-in surface rather than a 404.
		const context = await browser.newContext({ viewport: VIEWPORT });
		const page = await context.newPage();
		try {
			await gotoLanding(page, "/onboarding");
			await expect(page).toHaveURL(/\/auth(\?|$)/);
			await expect(page.getByRole("heading", { name: "Sign in to EnvSync" })).toBeVisible();
		} finally {
			await context.close().catch(() => undefined);
		}
	});
});
