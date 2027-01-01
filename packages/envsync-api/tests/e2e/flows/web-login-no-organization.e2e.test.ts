/**
 * A directory account with no organization membership can finish the code
 * exchange only as a generic 403. The authorization code is minted by Atrium.
 */
import { expect, test } from "bun:test";
import {
	calculateJwkThumbprint,
	exportJWK,
	generateKeyPair,
	SignJWT,
	type JWTHeaderParameters,
} from "jose";

import { publicTokenEndpoint } from "@/helpers/identity";
import { mintPasswordAuthorizationCode } from "@/helpers/password-code";
import { config } from "@/utils/env";

import { testRequest } from "../../helpers/request";
import { createAtriumTestUser } from "../helpers/atrium-bootstrap";
import { checkServiceHealth } from "../helpers/real-auth";

const AUTH_COOKIES = [
	"access_token",
	"refresh_token",
	"envsync_id_token",
	"envsync_csrf",
	"envsync_login_state",
	"envsync_active_membership",
	"envsync_dpop",
	"envsync_social_pin",
];

function cookieLines(headers: Headers): string[] {
	const many = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
	if (many.length > 0) return many;
	const single = headers.get("set-cookie");
	return single ? [single] : [];
}

function cleared(lines: string[], name: string): boolean {
	return lines.some((line) => {
		const pair = line.split(";")[0]?.trim() ?? "";
		return pair.startsWith(`${name}=`) && /max-age\s*=\s*0/i.test(line);
	});
}

async function pkce() {
	const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	const challenge = Buffer.from(digest).toString("base64url");
	return { verifier, challenge };
}

async function tokenProof() {
	const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
	const jwk = await exportJWK(publicKey);
	const jkt = await calculateJwkThumbprint(jwk, "sha256");
	const proof = await new SignJWT({
		htm: "POST",
		htu: publicTokenEndpoint(),
		jti: crypto.randomUUID(),
	})
		.setProtectedHeader({ alg: "ES256", typ: "dpop+jwt", jwk: jwk as JWTHeaderParameters["jwk"] })
		.setIssuedAt()
		.sign(privateKey);
	return { proof, jkt };
}

test("a real authorization code for a directory subject with no membership is rejected", async () => {
	await checkServiceHealth();
	const stamp = crypto.randomUUID().slice(0, 8);
	const email = `no-org-${stamp}@test.local`;
	const password = "E2eTest1!strong";
	const directoryUser = await createAtriumTestUser(
		config.ATRIUM_INTERNAL_URL,
		"atrium",
		config.ATRIUM_MANAGEMENT_CLIENT_ID,
		config.ATRIUM_MANAGEMENT_CLIENT_SECRET,
		{ email, firstName: "No", lastName: "Organization", password },
	);
	const { verifier, challenge } = await pkce();
	const minted = await mintPasswordAuthorizationCode({
		username: email,
		password,
		codeChallenge: challenge,
		redirectUri: config.ATRIUM_WEB_CALLBACK_URL,
	});
	expect(minted.code).toBeTruthy();

	const { proof } = await tokenProof();
	const response = await testRequest("/api/access/web/exchange", {
		method: "POST",
		headers: {
			DPoP: proof,
			"X-CSRF-Token": "csrf-token-value",
			Cookie:
				"access_token=stale-access; refresh_token=stale-refresh; envsync_csrf=csrf-token-value",
		},
		body: {
			code: minted.code,
			code_verifier: verifier,
			redirect_uri: config.ATRIUM_WEB_CALLBACK_URL,
			device_label: "Browser",
		},
	});

	expect(response.status).toBe(403);
	const body = await response.json<{ error?: string; code?: string; access_token?: string }>();
	expect(body).toEqual({
		error: "This account isn't in an organization yet.",
		code: "NO_ORGANIZATION",
	});
	const encoded = JSON.stringify(body);
	expect(encoded).not.toContain(directoryUser.directoryUserId);
	expect(encoded).not.toContain(email);
	expect(body.access_token).toBeUndefined();

	const lines = cookieLines(response.headers);
	for (const name of AUTH_COOKIES) {
		expect(cleared(lines, name)).toBe(true);
	}
	expect(lines.join("\n")).not.toContain("stale-access");
	expect(lines.join("\n")).not.toContain("stale-refresh");
}, 60_000);
