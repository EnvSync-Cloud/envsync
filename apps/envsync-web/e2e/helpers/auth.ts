import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";
import { chromium } from "playwright";

import { devSession } from "./api";
import { type AuthCredential, getStorageStatePath, getUiHarnessConfig, type UiRole, VIEWPORT } from "./config";
import { cookieHeader, newCookies } from "./cookies";

export type { AuthCredential } from "./config";

export async function waitForService(url: string, label: string) {
	const timeoutMs = 60_000;
	const startedAt = Date.now();
	while (Date.now() - startedAt < timeoutMs) {
		try {
			const response = await fetch(url, { redirect: "manual" });
			if (response.status < 500) return;
		} catch {
			// Service still starting.
		}
		await new Promise((done) => setTimeout(done, 1_000));
	}
	throw new Error(`${label} did not become reachable at ${url} within ${timeoutMs}ms`);
}

export async function waitForUiServices() {
	const config = getUiHarnessConfig();
	await Promise.all([
		waitForService(`${config.apiBaseUrl}/health`, "API"),
		waitForService(`${config.baseUrl}/login`, "Web app"),
	]);
}

/** The dashboard sends someone without a session to `/login`, so asking for a page is the test. */
export async function isSignedIn(context: BrowserContext) {
	const { baseUrl } = getUiHarnessConfig();
	const response = await fetch(`${baseUrl}/projects`, {
		headers: { Cookie: cookieHeader(await context.cookies(baseUrl)) },
		redirect: "manual",
	});
	await response.body?.cancel();
	if (response.status === 200) return true;
	const location = response.headers.get("location");
	if (location?.startsWith("/login")) return false;
	// Someone signed in goes on to the same page with their organization in front.
	if (location?.endsWith("/projects")) return true;
	throw new Error(`/projects answered ${response.status}, so it's unclear whether the session still works`);
}

/**
 * Gives the API's session to the dashboard, the way a company sign-in does. The cookies are sent by
 * hand, because the browser only shares them when both run under one parent domain.
 */
async function adoptDevSession(context: BrowserContext, credential: AuthCredential) {
	const session = await devSession(credential, true);
	if (!session) return false;
	// A new session ends the one it replaces, and other tests may still be using that.
	await context.clearCookies();
	const { baseUrl } = getUiHarnessConfig();
	const response = await fetch(`${baseUrl}/api/session/company`, {
		headers: { Cookie: cookieHeader(session.cookies) },
		redirect: "manual",
	});
	await context.addCookies(newCookies(response).map((cookie) => ({ ...cookie, url: baseUrl, httpOnly: true })));
	return isSignedIn(context);
}

/** Fills in the sign-in service's own pages. A headed run can also be finished by hand. */
async function signInOnPage(page: Page, credential: AuthCredential) {
	const config = getUiHarnessConfig();
	await page.goto(`${config.baseUrl}/login`);
	await page.getByRole("textbox", { name: "Email" }).fill(credential.email);
	await page.getByRole("button", { name: "Continue", exact: true }).click();
	const done = page.waitForURL(/\/projects$/, { timeout: config.loginTimeoutMs });
	if (config.allowLocalAutologin) {
		const submit = page.locator("button.primary");
		const username = page.locator("#username");
		const password = page.locator("#password");
		await username.or(password).first().waitFor();
		if (!(await password.isVisible())) {
			await username.fill(credential.email);
			await submit.click();
		}
		await password.fill(credential.password);
		await submit.click();
	}
	await done;
}

async function signIn(page: Page, credential: AuthCredential) {
	if (await adoptDevSession(page.context(), credential)) return;
	console.warn("[ui-login] signing in on the page instead");
	await signInOnPage(page, credential);
}

export async function createStoredContext(browser: Browser, storageKey: string) {
	return browser.newContext({ storageState: getStorageStatePath(storageKey), viewport: VIEWPORT });
}

export async function ensureCredentialStorageState(storageKey: string, credential: AuthCredential) {
	const config = getUiHarnessConfig();
	const file = getStorageStatePath(storageKey);
	const browser = await chromium.launch({
		headless: config.headless,
		slowMo: config.slowMoMs || undefined,
		executablePath: config.browserPath,
	});
	try {
		if (!config.freshLogin && existsSync(file)) {
			const context = await createStoredContext(browser, storageKey);
			const current = await isSignedIn(context);
			await context.close();
			if (current) return file;
		}
		const context = await browser.newContext({ viewport: VIEWPORT });
		const page = await context.newPage();
		page.setDefaultTimeout(config.actionTimeoutMs);
		await signIn(page, credential);
		mkdirSync(path.dirname(file), { recursive: true });
		await context.storageState({ path: file });
		return file;
	} finally {
		if (!config.keepOpen) await browser.close();
	}
}

export async function ensureRoleStorageState(role: UiRole) {
	return ensureCredentialStorageState(role, getUiHarnessConfig().roleCredentials[role]);
}

export async function createRoleContext(browser: Browser, role: UiRole) {
	return createStoredContext(browser, role);
}

export async function ensureAuthenticatedPage(page: Page, credential: AuthCredential) {
	page.setDefaultTimeout(getUiHarnessConfig().actionTimeoutMs);
	if (!(await isSignedIn(page.context()))) await signIn(page, credential);
}
