import { expect, test, type Page, type Route } from "@playwright/test";

import { gotoLanding } from "../../helpers/landing";

test.use({ storageState: { cookies: [], origins: [] } });

const SSO_ERROR = "We couldn't start SSO for that organization.";

function corsHeaders(route: Route): Record<string, string> {
	const origin = route.request().headers().origin;
	if (!origin) return {};
	return {
		"access-control-allow-origin": origin,
		"access-control-allow-credentials": "true",
	};
}

async function stubUnauthenticatedSession(page: Page) {
	await page.route("**/api/auth/me", async route => {
		await route.fulfill({
			status: 401,
			contentType: "application/json",
			headers: corsHeaders(route),
			body: JSON.stringify({ error: "Authentication required", code: "AUTH_MISSING" }),
		});
	});
}

test.describe("landing auth card", () => {
	test("renders /auth without a session and does not loop", async ({ page }) => {
		await stubUnauthenticatedSession(page);
		await gotoLanding(page, "/auth");
		await expect(page.getByRole("heading", { name: "Sign in to EnvSync" })).toBeVisible();
		await expect(page.getByTestId("auth-continue")).toBeVisible();
		await expect(page.getByTestId("auth-social-github")).toBeVisible();
		await expect(page.getByTestId("auth-social-google")).toBeVisible();
		await expect(page.getByTestId("auth-social-microsoft")).toHaveCount(0);
		await expect(page).toHaveURL(/\/auth\/?$/);
		await expect(page).not.toHaveURL(/\/login/);
	});

	test("a failed SSO start shows the generic error on the auth card", async ({ page }) => {
		await stubUnauthenticatedSession(page);
		await page.route("**/api/saml/sso/**", async route => {
			await route.fulfill({
				status: 400,
				contentType: "application/json",
				headers: corsHeaders(route),
				body: JSON.stringify({ error: "sso unavailable" }),
			});
		});

		await gotoLanding(page, "/auth");
		await page.locator("#org-slug").fill("acme");
		await page.getByTestId("auth-sso-submit").click();
		await expect(page.getByRole("alert").filter({ hasText: SSO_ERROR })).toBeVisible();
		await expect(page).toHaveURL(/\/auth\/?$/);
	});

	test("Continue with EnvSync follows the web login URL", async ({ page }) => {
		const loginUrl = "https://idp.example.test/oauth/authorize?state=abc";
		await stubUnauthenticatedSession(page);

		const webLogins: Array<{ method: string; url: string }> = [];
		await page.route("**/api/access/web", async route => {
			const request = route.request();
			if (new URL(request.url()).pathname !== "/api/access/web") {
				await route.fallback();
				return;
			}
			webLogins.push({ method: request.method(), url: request.url() });
			await route.fulfill({
				status: 201,
				contentType: "application/json",
				headers: corsHeaders(route),
				body: JSON.stringify({ loginUrl }),
			});
		});
		await page.route(loginUrl, async route => {
			await route.fulfill({ status: 200, contentType: "text/html", body: "<p>idp</p>" });
		});

		await gotoLanding(page, "/auth");
		await page.getByTestId("auth-continue").click();
		await page.waitForURL(loginUrl);
		expect(webLogins).toHaveLength(1);
		expect(webLogins[0].method).toBe("GET");
		expect(new URL(webLogins[0].url).pathname).toBe("/api/access/web");
	});

	test("Continue with SSO POSTs JSON then assigns redirect_url", async ({ page }) => {
		const idpUrl = "https://idp.example.test/sso?SAMLRequest=abc";
		await stubUnauthenticatedSession(page);

		const ssoRequests: Array<{ method: string; url: string }> = [];
		await page.route("**/api/saml/sso/**", async route => {
			const request = route.request();
			ssoRequests.push({ method: request.method(), url: request.url() });
			if (request.method() !== "POST") {
				await route.fulfill({
					status: 405,
					headers: corsHeaders(route),
					body: "method not allowed",
				});
				return;
			}
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				headers: corsHeaders(route),
				body: JSON.stringify({ redirect_url: idpUrl, request_id: "req_1" }),
			});
		});
		await page.route(idpUrl, async route => {
			await route.fulfill({ status: 200, contentType: "text/plain", body: "idp" });
		});

		await gotoLanding(page, "/auth");
		await page.locator("#org-slug").fill("acme");
		await page.getByTestId("auth-sso-submit").click();
		await page.waitForURL(idpUrl);
		expect(ssoRequests).toHaveLength(1);
		expect(ssoRequests[0].method).toBe("POST");
		expect(ssoRequests[0].url).toContain("/api/saml/sso/acme");
	});
});
