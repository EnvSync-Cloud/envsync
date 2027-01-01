import { afterEach, describe, expect, test } from "bun:test";

import { allowedWebRedirectUri } from "@/controllers/access.controller";
import { config } from "@/utils/env";

import { testRequest } from "../helpers/request";

const original = {
	LANDING_PAGE_URL: config.LANDING_PAGE_URL,
	ATRIUM_WEB_CALLBACK_URL: config.ATRIUM_WEB_CALLBACK_URL,
};

afterEach(() => {
	Object.assign(config, original);
});

const LOCAL_ALIASES = [
	"http://localhost:8002/auth",
	"http://127.0.0.1:8002/auth",
	"http://lvh.me:8002/auth",
	"http://landing.lvh.me:8002/auth",
];

describe("allowedWebRedirectUri", () => {
	test("a local installation accepts the fixed landing aliases", () => {
		expect(allowedWebRedirectUri(config.ATRIUM_WEB_CALLBACK_URL)).toBe(true);
		expect(allowedWebRedirectUri(`${config.LANDING_PAGE_URL.replace(/\/$/, "")}/auth`)).toBe(true);
		for (const alias of LOCAL_ALIASES) expect(allowedWebRedirectUri(alias)).toBe(true);
		expect(allowedWebRedirectUri("http://lvh.me:8002/auth/extra")).toBe(false);
		expect(allowedWebRedirectUri("http://lvh.me:8003/auth")).toBe(false);
		expect(allowedWebRedirectUri("http://lvh.me.evil.example/auth")).toBe(false);
		expect(allowedWebRedirectUri("https://evil.example/auth")).toBe(false);
	});

	test("production stays on the configured landing callback and web callback", () => {
		Object.assign(config, {
			LANDING_PAGE_URL: "https://envsync.cloud",
			ATRIUM_WEB_CALLBACK_URL: "https://app.envsync.cloud/auth/callback",
		});
		expect(allowedWebRedirectUri("https://app.envsync.cloud/auth/callback")).toBe(true);
		expect(allowedWebRedirectUri("https://envsync.cloud/auth")).toBe(true);
		for (const alias of LOCAL_ALIASES) expect(allowedWebRedirectUri(alias)).toBe(false);
		expect(allowedWebRedirectUri("https://envsync.cloud/auth/extra")).toBe(false);
		expect(allowedWebRedirectUri("https://evil.example/auth")).toBe(false);
	});
});

describe("GET /api/access/web redirect_uri", () => {
	test("a local install can start sign-in back to the lvh.me card", async () => {
		const response = await testRequest("/api/access/web", {
			query: { redirect_uri: "http://lvh.me:8002/auth" },
		});
		expect(response.status).toBe(201);
		const body = await response.json<{ loginUrl?: string }>();
		expect(body.loginUrl).toContain("redirect_uri=http%3A%2F%2Flvh.me%3A8002%2Fauth");
	});

	test("production rejects a local alias", async () => {
		Object.assign(config, {
			LANDING_PAGE_URL: "https://envsync.cloud",
			ATRIUM_WEB_CALLBACK_URL: "https://app.envsync.cloud/auth/callback",
		});
		const response = await testRequest("/api/access/web", {
			query: { redirect_uri: "http://lvh.me:8002/auth" },
		});
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ code: "REDIRECT_URI_INVALID" });
	});
});
