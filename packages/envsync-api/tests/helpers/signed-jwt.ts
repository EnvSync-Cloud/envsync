/**
 * RS256 tokens for mock suites that need the real `jwtVerify` checks
 * (signature, issuer, expiry) instead of an unverified decode.
 * `test-token-` values stay valid so the shared harness can still sign in.
 */
import { generateKeyPairSync } from "node:crypto";

import { jwtVerify, SignJWT, type JWTPayload } from "jose";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

function issuer() {
	return process.env.ATRIUM_ISSUER || "http://localhost:8080";
}

export async function verifySignedTestJwt(token: string) {
	if (token.startsWith("test-token-")) {
		return { sub: token.slice("test-token-".length), iss: issuer(), aud: "test" };
	}
	const { payload } = await jwtVerify(token, publicKey, {
		issuer: issuer(),
		algorithms: ["RS256"],
	});
	return payload;
}

export function signTestJwt(
	sub: string,
	claims: Record<string, unknown> = {},
	options?: { exp?: number; iat?: number },
) {
	const now = Math.floor(Date.now() / 1000);
	const exp = options?.exp ?? now + 15 * 60;
	const iat = options?.iat ?? (exp <= now ? exp - 60 : now);
	return new SignJWT(claims as JWTPayload)
		.setProtectedHeader({ alg: "RS256", typ: "JWT" })
		.setIssuer(issuer())
		.setSubject(sub)
		.setIssuedAt(iat)
		.setExpirationTime(exp)
		.sign(privateKey);
}
