import { afterEach, describe, expect, test } from "bun:test";

import { sharedCookieDomain, shouldUseSecureCookies, webAuthCookiePolicy } from "@/helpers/web-auth";
import { config } from "@/utils/env";

const original = {
	NODE_ENV: config.NODE_ENV,
	DASHBOARD_URL: config.DASHBOARD_URL,
};

afterEach(() => {
	Object.assign(config, original);
});

describe("web auth cookie policy", () => {
	test("shares HttpOnly refresh cookies across app.envsync.cloud and api.envsync.cloud", () => {
		Object.assign(config, {
			NODE_ENV: "production",
			DASHBOARD_URL: "https://app.envsync.cloud",
		});
		expect(sharedCookieDomain()).toBe(".envsync.cloud");
		expect(shouldUseSecureCookies()).toBe(true);
		expect(webAuthCookiePolicy()).toEqual({
			domain: ".envsync.cloud",
			secure: true,
			sameSite: "Lax",
			refresh: { httpOnly: true, path: "/api" },
			dpop: { httpOnly: false, path: "/" },
			csrf: { httpOnly: false, path: "/" },
		});
	});

	test("keeps host-only cookies on localhost", () => {
		Object.assign(config, {
			NODE_ENV: "development",
			DASHBOARD_URL: "http://localhost:8001",
		});
		expect(sharedCookieDomain()).toBeUndefined();
		expect(shouldUseSecureCookies()).toBe(false);
	});
});
