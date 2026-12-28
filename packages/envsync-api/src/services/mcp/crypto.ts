import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export function sha256Hex(value: string) {
	return createHash("sha256").update(value).digest("hex");
}

export function secretsMatch(presented: string, expected: string) {
	const left = createHash("sha256").update(presented).digest();
	const right = createHash("sha256").update(expected).digest();
	return timingSafeEqual(left, right);
}

/** Compare a presented secret to a stored sha256 hex digest. */
export function hashMatches(presented: string, storedHash: string) {
	const actual = Buffer.from(sha256Hex(presented));
	const expected = Buffer.from(storedHash);
	if (actual.length === 0 || actual.length !== expected.length) return false;
	return timingSafeEqual(actual, expected);
}

export function randomSecret() {
	return randomBytes(32).toString("base64url");
}
