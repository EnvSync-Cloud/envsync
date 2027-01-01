import { afterEach, expect, spyOn, test } from "bun:test";
import {
	calculateJwkThumbprint,
	exportJWK,
	generateKeyPair,
	SignJWT,
	type JWK,
	type JWTHeaderParameters,
} from "jose";

import * as identity from "@/helpers/identity";
import * as jwt from "@/helpers/jwt";
import { publicTokenEndpoint } from "@/helpers/identity";

import { testRequest } from "../helpers/request";

const SUBJECT = "directory-subject-should-stay-server-side";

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

afterEach(() => {
	(identity.exchangeAuthorizationCode as { mockRestore?: () => void }).mockRestore?.();
	(jwt.verifyJWTToken as { mockRestore?: () => void }).mockRestore?.();
});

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

async function deviceProof() {
	const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
	const jwk = await exportJWK(publicKey);
	const jkt = await calculateJwkThumbprint(jwk, "sha256");
	const proof = await new SignJWT({
		htm: "POST",
		htu: publicTokenEndpoint(),
		jti: crypto.randomUUID(),
	})
		.setProtectedHeader({
			alg: "ES256",
			typ: "dpop+jwt",
			jwk: jwk as JWTHeaderParameters["jwk"],
		})
		.setIssuedAt()
		.sign(privateKey);
	return { proof, jkt, jwk: jwk as JWK };
}

test("web exchange of a directory subject with no organization returns 403 and clears auth cookies", async () => {
	const { proof, jkt } = await deviceProof();
	const exchange = spyOn(identity, "exchangeAuthorizationCode").mockResolvedValue({
		access_token: `no-org-token-for-${SUBJECT}`,
		refresh_token: "refresh-should-not-stick",
		expires_in: 900,
		refresh_expires_in: 86_400,
		token_type: "DPoP",
	});
	spyOn(jwt, "verifyJWTToken").mockResolvedValue({
		sub: SUBJECT,
		cnf: { jkt },
	} as Awaited<ReturnType<typeof jwt.verifyJWTToken>>);

	const response = await testRequest("/api/access/web/exchange", {
		method: "POST",
		headers: {
			DPoP: proof,
			"X-CSRF-Token": "csrf-token-value",
			Cookie:
				"access_token=stale-access; refresh_token=stale-refresh; envsync_csrf=csrf-token-value",
		},
		body: {
			code: "authorization-code-without-membership",
			code_verifier: "v".repeat(43),
		},
	});

	expect(response.status).toBe(403);
	const body = await response.json<{ error?: string; code?: string; access_token?: string }>();
	expect(body).toEqual({
		error: "This account isn't in an organization yet.",
		code: "NO_ORGANIZATION",
	});
	expect(JSON.stringify(body)).not.toContain(SUBJECT);
	expect(body.access_token).toBeUndefined();
	expect(exchange).toHaveBeenCalled();

	const lines = cookieLines(response.headers);
	for (const name of AUTH_COOKIES) {
		expect(cleared(lines, name)).toBe(true);
	}
	expect(lines.join("\n")).not.toContain("stale-access");
	expect(lines.join("\n")).not.toContain("refresh-should-not-stick");
});
