import { expect, spyOn, test } from "bun:test";

import { AccessController } from "@/controllers/access.controller";
import * as passwordCode from "@/helpers/password-code";
import {
	AtriumPasswordCodeUnsupported,
	mintPasswordAuthorizationCode,
	PASSWORD_CODE_PATH,
} from "@/helpers/password-code";
import { config } from "@/utils/env";

import { testRequest } from "../helpers/request";

const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

test("password-code calls Atrium's confidential endpoint and refuses tokens", async () => {
	const seen: Array<{ url: string; body: string; authorization: string }> = [];
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const headers = new Headers(init?.headers);
		seen.push({
			url: String(input),
			body: String(init?.body ?? ""),
			authorization: headers.get("authorization") ?? "",
		});
		return new Response(JSON.stringify({ code: "one-time-code" }), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
	});
	const minted = await mintPasswordAuthorizationCode({
		username: "ada@example.com",
		password: "correct-horse",
		codeChallenge: challenge,
		redirectUri: config.ATRIUM_WEB_CALLBACK_URL,
	});
	expect(minted).toEqual({ code: "one-time-code" });
	expect(seen[0]?.url).toBe(`${config.ATRIUM_INTERNAL_URL.replace(/\/$/, "")}${PASSWORD_CODE_PATH}`);
	expect(seen[0]?.body).toContain(`"code_challenge":"${challenge}"`);
	expect(seen[0]?.body).toContain('"code_challenge_method":"S256"');
	expect(seen[0]?.body).not.toContain("grant_type");
	expect(seen[0]?.authorization.startsWith("Basic ")).toBe(true);
	fetchSpy.mockRestore();
});

test("a missing Atrium password-code route is reported and not replaced with the password grant", async () => {
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async (input) => {
		expect(String(input)).not.toContain("/oauth/token");
		return new Response("not found", { status: 404 });
	});
	await expect(
		mintPasswordAuthorizationCode({
			username: "ada@example.com",
			password: "correct-horse",
			codeChallenge: challenge,
			redirectUri: config.ATRIUM_WEB_CALLBACK_URL,
		}),
	).rejects.toBeInstanceOf(AtriumPasswordCodeUnsupported);
	fetchSpy.mockRestore();
});

test("POST /api/access/web/password returns only the authorization code", async () => {
	const mint = spyOn(passwordCode, "mintPasswordAuthorizationCode").mockResolvedValue({ code: "bound-code" });
	const response = await testRequest("/api/access/web/password", {
		method: "POST",
		body: {
			email: "ada@example.com",
			password: "correct-horse",
			code_challenge: challenge,
			code_challenge_method: "S256",
		},
	});
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({
		code: "bound-code",
		redirect_uri: config.ATRIUM_WEB_CALLBACK_URL,
	});
	expect(mint).toHaveBeenCalled();
	expect(AccessController.passwordWebLogin).toBeTypeOf("function");
	mint.mockRestore();
});

test("POST /api/access/web/password reports the missing Atrium endpoint", async () => {
	const mint = spyOn(passwordCode, "mintPasswordAuthorizationCode").mockRejectedValue(
		new AtriumPasswordCodeUnsupported("http://atrium:8080/oauth/password-code"),
	);
	const response = await testRequest("/api/access/web/password", {
		method: "POST",
		body: {
			email: "ada@example.com",
			password: "correct-horse",
			code_challenge: challenge,
			code_challenge_method: "S256",
		},
	});
	expect(response.status).toBe(501);
	expect(await response.json()).toMatchObject({
		code: "ATRIUM_PASSWORD_CODE_UNSUPPORTED",
		endpoint: "POST /oauth/password-code",
	});
	mint.mockRestore();
});
