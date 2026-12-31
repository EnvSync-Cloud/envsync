import "@tanstack/react-start/server-only";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export const newId = () => randomBytes(32).toString("base64url");

/** Redis sees only this hash, so reading the store does not reveal a usable cookie. */
export const storeKey = (id: string) => createHash("sha256").update(id).digest("base64url");

/** The key needs both the server secret and the cookie, so neither one alone opens a session. */
function keyFor(secret: string, id: string) {
  return Buffer.from(hkdfSync("sha256", secret, id, "envsync-web-session", 32));
}

export function seal(value: unknown, secret: string, id: string) {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", keyFor(secret, id), nonce);
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64url");
}

export function unseal<T>(sealed: string, secret: string, id: string): T | null {
  try {
    const bytes = Buffer.from(sealed, "base64url");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      keyFor(secret, id),
      bytes.subarray(0, NONCE_BYTES),
      { authTagLength: TAG_BYTES },
    );
    decipher.setAuthTag(bytes.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES));
    const body = bytes.subarray(NONCE_BYTES + TAG_BYTES);
    return JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8"));
  } catch {
    return null;
  }
}
