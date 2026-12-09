import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { DB } from "@/libs/db";

const PREFIX = "evb1:";

function decodeKey(raw: string): Buffer | null {
	const trimmed = raw.trim();
	if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, "hex");
	try {
		const decoded = Buffer.from(trimmed, "base64");
		if (decoded.length === 32) return decoded;
	} catch {
		return null;
	}
	return null;
}

export function sealBrokerSecret(plaintext: string, key: Buffer): string {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
	const tag = cipher.getAuthTag();
	return `${PREFIX}${Buffer.concat([iv, tag, ciphertext]).toString("base64url")}`;
}

export function openBrokerSecret(sealed: string, key: Buffer): string {
	if (!sealed.startsWith(PREFIX)) throw new Error("BROKER_CREDENTIAL_UNREADABLE");
	const packed = Buffer.from(sealed.slice(PREFIX.length), "base64url");
	if (packed.length < 12 + 16 + 1) throw new Error("BROKER_CREDENTIAL_UNREADABLE");
	const iv = packed.subarray(0, 12);
	const tag = packed.subarray(12, 28);
	const ciphertext = packed.subarray(28);
	const decipher = createDecipheriv("aes-256-gcm", key, iv);
	decipher.setAuthTag(tag);
	return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export async function brokerKey(): Promise<Buffer> {
	const fromEnv = decodeKey(process.env.ENVSYNC_BROKER_DATA_KEY ?? "");
	if (fromEnv) return fromEnv;

	const db = await DB.getInstance();
	const existing = await db
		.selectFrom("broker_install_key")
		.select(["key_b64"])
		.where("id", "=", "default")
		.executeTakeFirst();
	if (existing) {
		const decoded = decodeKey(existing.key_b64);
		if (!decoded) throw new Error("BROKER_KEY_INVALID");
		return decoded;
	}

	const key = randomBytes(32);
	const keyB64 = key.toString("base64");
	await db
		.insertInto("broker_install_key")
		.values({ id: "default", key_b64: keyB64, created_at: new Date() })
		.onConflict(conflict => conflict.column("id").doNothing())
		.execute();
	const stored = await db
		.selectFrom("broker_install_key")
		.select(["key_b64"])
		.where("id", "=", "default")
		.executeTakeFirstOrThrow();
	const decoded = decodeKey(stored.key_b64);
	if (!decoded) throw new Error("BROKER_KEY_INVALID");
	return decoded;
}
