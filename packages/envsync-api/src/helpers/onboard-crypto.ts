import {
	createCipheriv,
	createDecipheriv,
	createHash,
	randomBytes,
	randomInt,
	timingSafeEqual,
} from "node:crypto";

import { config } from "@/utils/env";

const AES_GCM = "aes-256-gcm";

export function onboardPepper(): Buffer {
	return createHash("sha256").update(config.ATRIUM_WEB_CLIENT_SECRET).digest();
}

export function hashOnboardSecret(secret: string): string {
	return createHash("sha256").update(onboardPepper()).update(secret).digest("hex");
}

export function secretsMatch(presented: string, storedHex: string): boolean {
	const left = Buffer.from(hashOnboardSecret(presented), "hex");
	const right = Buffer.from(storedHex, "hex");
	if (left.length !== right.length) {
		timingSafeEqual(left, left);
		return false;
	}
	return timingSafeEqual(left, right);
}

export function generateOnboardId(prefix: string, bytes = 18): string {
	return `${prefix}${randomBytes(bytes).toString("base64url")}`;
}

export function generatePollSecret(): string {
	return randomBytes(32).toString("base64url");
}

export function generateBrowserNonce(): string {
	return randomBytes(32).toString("base64url");
}

export function generateSignupOtpCode(): string {
	return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function generateBootstrapPassword(): string {
	return `Aa1!${randomBytes(24).toString("base64url")}`;
}

function bootstrapKey(): Buffer {
	return createHash("sha256").update(onboardPepper()).update("bootstrap").digest();
}

export function encryptBootstrapSecret(plaintext: string): string {
	const iv = randomBytes(12);
	const cipher = createCipheriv(AES_GCM, bootstrapKey(), iv);
	const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
	const tag = cipher.getAuthTag();
	return Buffer.concat([iv, tag, encrypted]).toString("base64url");
}

export function decryptBootstrapSecret(blob: string): string {
	const raw = Buffer.from(blob, "base64url");
	if (raw.length < 29) {
		throw new Error("bootstrap secret is invalid");
	}
	const iv = raw.subarray(0, 12);
	const tag = raw.subarray(12, 28);
	const encrypted = raw.subarray(28);
	const decipher = createDecipheriv(AES_GCM, bootstrapKey(), iv);
	decipher.setAuthTag(tag);
	return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

export function hashClientIp(ip: string): string {
	return hashOnboardSecret(ip.trim());
}
