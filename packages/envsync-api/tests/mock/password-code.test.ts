import { expect, spyOn, test } from "bun:test";

import { AccessController } from "@/controllers/access.controller";
import * as passwordCode from "@/helpers/password-code";
import {
	AtriumPasswordCodeUnsupported,
	mintPasswordAuthorizationCode,
	PASSWORD_CODE_PATH,
	PasswordCodeHTTPError,
} from "@/helpers/password-code";
import { discoveryAllowsDpopRotation } from "@/helpers/atrium-features";
import { config } from "@/utils/env";

import { testRequest } from "../helpers/request";

const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

test("DPoP rotation follows password_code_endpoint and nothing older", () => {
	expect(discoveryAllowsDpopRotation({ token_endpoint: "https://auth.example/oauth/token" })).toBe(false);
	expect(discoveryAllowsDpopRotation(null)).toBe(false);
	expect(
		discoveryAllowsDpopRotation({
			password_code_endpoint: "https://auth.example/oauth/password-code",
		}),
	).toBe(true);
});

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

test("a 403 from Atrium keeps the oauth error for the caller", async () => {
	const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => {
		return new Response(
			JSON.stringify({
				error: "mfa_required",
				error_description: "Multi-factor authentication is required. Complete sign-in in the browser.",
			}),
			{ status: 403, headers: { "Content-Type": "application/json" } },
		);
	});
	try {
		await mintPasswordAuthorizationCode({
			username: "ada@example.com",
			password: "correct-horse",
			codeChallenge: challenge,
			redirectUri: config.ATRIUM_WEB_CALLBACK_URL,
		});
		throw new Error("expected the mint to fail");
	} catch (error) {
		expect(error).toBeInstanceOf(PasswordCodeHTTPError);
		expect((error as PasswordCodeHTTPError).status).toBe(403);
		expect((error as PasswordCodeHTTPError).oauthError).toBe("mfa_required");
	} finally {
		fetchSpy.mockRestore();
	}
});

test("POST /api/access/web/password returns structured 403s", async () => {
	const cases = [
		["mfa_required", "MFA_REQUIRED"],
		["migration_required", "MIGRATION_REQUIRED"],
		["interaction_required", "INTERACTION_REQUIRED"],
	] as const;
	for (const [oauthError, code] of cases) {
		const mint = spyOn(passwordCode, "mintPasswordAuthorizationCode").mockRejectedValue(
			new PasswordCodeHTTPError(403, oauthError, "browser step"),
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
		expect(response.status).toBe(403);
		expect(await response.json()).toMatchObject({ code });
		mint.mockRestore();
	}
});

test("web authorize asks for a fragment response without dropping the query fallback", async () => {
	const response = await testRequest("/api/access/web", {
		query: { code_challenge: challenge },
	});
	expect(response.status).toBe(201);
	const body = (await response.json()) as { loginUrl?: string };
	const login = new URL(body.loginUrl ?? "");
	expect(login.searchParams.get("response_mode")).toBe("fragment");
	expect(login.searchParams.get("response_type")).toBe("code");
	expect(login.searchParams.get("code_challenge")).toBe(challenge);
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
