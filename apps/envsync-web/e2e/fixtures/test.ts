import { test as base, expect } from "@playwright/test";

import {
	createRoleContext,
	createStoredContext,
	ensureAuthenticatedPage,
	ensureCredentialStorageState,
} from "../helpers/auth";
import { type AuthCredential, getUiHarnessConfig, uniqueName, type UiRole } from "../helpers/config";

type Context = import("@playwright/test").BrowserContext;
type Fixtures = {
	roleFactory: (role: UiRole) => Promise<Context>;
	credentialFactory: (storageKey: string, credential: AuthCredential) => Promise<Context>;
	makeName: (prefix: string) => string;
	/** Fails a test whose page reached for the API. The dashboard's own server does that. */
	serverOnly: void;
};

export const test = base.extend<Fixtures>({
	page: async ({ page }, use) => {
		await ensureAuthenticatedPage(page, getUiHarnessConfig().roleCredentials.master);
		await use(page);
	},
	roleFactory: async ({ browser }, use) => {
		await use((role) => createRoleContext(browser, role));
	},
	credentialFactory: async ({ browser }, use) => {
		await use(async (storageKey, credential) => {
			await ensureCredentialStorageState(storageKey, credential);
			return createStoredContext(browser, storageKey);
		});
	},
	makeName: async ({}, use) => {
		await use((prefix) => uniqueName(prefix));
	},
	serverOnly: [
		async ({ context }, use) => {
			const api = new URL(getUiHarnessConfig().apiBaseUrl).origin;
			const reached: string[] = [];
			context.on("request", (request) => {
				if (request.url().startsWith(api)) reached.push(`${request.method()} ${request.url()}`);
			});
			await use();
			expect(reached, "requests from the browser to the API").toEqual([]);
		},
		{ auto: true },
	],
});

export { expect };
