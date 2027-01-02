import { describe, expect, test } from "bun:test";

import { AppError } from "@/libs/errors";
import {
	hostedConsentBody,
	hostedLoginBody,
	postHostedOAuth,
	safeOAuthRedirect,
} from "@/helpers/mcp-oauth-ui";

const secret = "s".repeat(32);

describe("hosted MCP OAuth proxy", () => {
	test("stays disabled until the API secret is set", async () => {
		await expect(
			postHostedOAuth({ baseUrl: "http://atrium:8080", apiSecret: "" }, "context", { flow: "tok" }),
		).rejects.toMatchObject({ code: "HOSTED_OAUTH_DISABLED" });
	});

	test("forwards the confidential secret and refuses a caller redirect_uri", async () => {
		let seen: { url?: string; authorization?: string; body?: string } = {};
		const fetchImpl = (async (url: string, init: RequestInit) => {
			seen = {
				url,
				authorization: new Headers(init.headers).get("authorization") ?? "",
				body: String(init.body),
			};
			return new Response(JSON.stringify({ step: "consent", client_name: "Cursor" }), { status: 200 });
		}) as typeof fetch;
		const body = hostedConsentBody({
			flow: "user-token",
			decision: "approve",
			scopes: ["openid", "mcp:access.read"],
			organization: "org-1",
		});
		expect(body).not.toHaveProperty("redirect_uri");
		expect(hostedLoginBody({ flow: "t", username: "ada", password: "secret" })).not.toHaveProperty("redirect_uri");
		const result = await postHostedOAuth(
			{ baseUrl: "http://atrium:8080/", apiSecret: secret, fetchImpl },
			"consent",
			body,
		);
		expect(seen.url).toBe("http://atrium:8080/oauth/hosted/consent");
		expect(seen.authorization).toBe(`Bearer ${secret}`);
		expect(seen.body).toContain("mcp:access.read");
		expect(seen.body).not.toContain("redirect_uri");
		expect(result.body.step).toBe("consent");
	});

	test("rejects an unbound script redirect from Atrium", async () => {
		const fetchImpl = (async () =>
			new Response(JSON.stringify({ redirect_to: "javascript:alert(1)" }), { status: 200 })) as typeof fetch;
		await expect(
			postHostedOAuth(
				{ baseUrl: "http://atrium:8080", apiSecret: secret, fetchImpl },
				"consent",
				hostedConsentBody({ flow: "user-token", decision: "deny" }),
			),
		).rejects.toBeInstanceOf(AppError);
	});

	test("passes a client callback and a native app redirect through", () => {
		expect(safeOAuthRedirect("https://client.example/cb?error=access_denied&state=state-1#_")).toContain(
			"access_denied",
		);
		expect(safeOAuthRedirect("cursor://anysphere.cursor-mcp/oauth/callback?code=1&state=s")).toContain("code=1");
		expect(safeOAuthRedirect("javascript:alert(1)")).toBeNull();
	});

	test("does not add redirect_uri when the caller tries to smuggle one", async () => {
		await expect(
			postHostedOAuth(
				{ baseUrl: "http://atrium:8080", apiSecret: secret, fetchImpl: fetch },
				"consent",
				{ ...hostedConsentBody({ flow: "t", decision: "deny" }), redirect_uri: "https://evil.example/cb" },
			),
		).rejects.toMatchObject({ code: "HOSTED_OAUTH_REDIRECT" });
	});
});
