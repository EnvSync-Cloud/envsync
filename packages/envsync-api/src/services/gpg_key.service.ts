import { v4 as uuidv4 } from "uuid";
import * as openpgp from "openpgp";

import { cacheAside, invalidateCache } from "@/helpers/cache";
import { CacheKeys, CacheTTL } from "@/helpers/cache-keys";
import { DB, JsonValue } from "@/libs/db";
import { orNotFound, BusinessRuleError, NotFoundError } from "@/libs/errors";
import { KMSClient } from "@/libs/kms/client";
import { getVaultSessionToken } from "@/libs/kms/session-manager";
import { assertMemberVaultScope, GPG_VAULT_SCOPE_ID } from "@/services/vault-scope.service";
import { runSaga } from "@/helpers/saga";
import { randomBytes } from "node:crypto";

type GpgAlgorithm = "rsa" | "ecc-curve25519" | "ecc-p256" | "ecc-p384";

function algorithmToOpenPGP(algorithm: GpgAlgorithm, keySize?: number) {
	switch (algorithm) {
		case "rsa":
			return { type: "rsa" as const, rsaBits: keySize || 4096 };
		case "ecc-curve25519":
			return { type: "ecc" as const, curve: "curve25519" as const };
		case "ecc-p256":
			return { type: "ecc" as const, curve: "p256" as const };
		case "ecc-p384":
			return { type: "ecc" as const, curve: "p384" as const };
	}
}

/**
 * Parse a private_key_ref to extract org_id and fingerprint.
 * New format: vault:gpg:{org_id}:{fingerprint}
 * Legacy format: envsync/{org_id}/gpg/{fingerprint}
 */
function parsePrivateKeyRef(ref: string): { orgId: string; fingerprint: string } | null {
	// New format
	if (ref.startsWith("vault:gpg:")) {
		const parts = ref.split(":");
		if (parts.length >= 4) {
			return { orgId: parts[2], fingerprint: parts[3] };
		}
	}
	// Legacy Vault KV path format: {mount}/{org_id}/gpg/{fingerprint}
	const match = ref.match(/^[^/]+\/([^/]+)\/gpg\/([^/]+)$/);
	if (match) {
		return { orgId: match[1], fingerprint: match[2] };
	}
	return null;
}

export class GpgKeyService {
	public static generateKey = async ({
		org_id,
		user_id,
		name,
		email,
		algorithm,
		key_size,
		usage_flags,
		expires_in_days,
		is_default,
	}: {
		org_id: string;
		user_id: string;
		name: string;
		email: string;
		algorithm: GpgAlgorithm;
		key_size?: number;
		usage_flags: string[];
		expires_in_days?: number;
		is_default?: boolean;
	}) => {
		const passphrase = randomBytes(32).toString("hex");

		const algoConfig = algorithmToOpenPGP(algorithm, key_size);
		const { privateKey, publicKey } = await openpgp.generateKey({
			...algoConfig,
			userIDs: [{ name, email }],
			passphrase,
			format: "armored",
		} as openpgp.KeyOptions & { format: 'armored' });

		const parsedPublic = await openpgp.readKey({ armoredKey: publicKey });
		const fingerprint = parsedPublic.getFingerprint().toUpperCase();
		const keyId = fingerprint.slice(-16);

		const privateKeyRef = `vault:gpg:${org_id}:${fingerprint}`;
		const now = new Date();
		const expiresAt = expires_in_days
			? new Date(now.getTime() + expires_in_days * 24 * 60 * 60 * 1000)
			: null;

		let gpgKeyRow: Record<string, unknown> | undefined;
		let gpgKeyId: string | undefined;

		await runSaga("generateGpgKey", {}, [
			{
				name: "vault-write",
				execute: async () => {
					await assertMemberVaultScope(user_id, org_id, GPG_VAULT_SCOPE_ID);
					const kms = await KMSClient.getInstance();
					const sessionToken = await getVaultSessionToken(user_id, org_id, "vault:write");
					const blob = JSON.stringify({ armored_private_key: privateKey, passphrase });
					await kms.vaultWrite(
						{
							orgId: org_id,
							scopeId: "gpg",
							entryType: "gpg",
							key: fingerprint,
							value: Buffer.from(blob, "utf-8"),
							createdBy: user_id,
						},
						sessionToken,
					);
				},
				compensate: async () => {
					await assertMemberVaultScope(user_id, org_id, GPG_VAULT_SCOPE_ID);
					const kms = await KMSClient.getInstance();
					const sessionToken = await getVaultSessionToken(user_id, org_id, "vault:delete");
					await kms.vaultDestroy(org_id, "gpg", "gpg", fingerprint, undefined, 0, sessionToken);
				},
			},
			{
				name: "db-insert",
				execute: async () => {
					const db = await DB.getInstance();

					// Use a transaction to atomically unset defaults + insert the new key
					const result = await db.transaction().execute(async (trx) => {
						if (is_default) {
							await trx
								.updateTable("gpg_keys")
								.set({ is_default: false, updated_at: now })
								.where("org_id", "=", org_id)
								.where("is_default", "=", true)
								.execute();
						}

						return trx
							.insertInto("gpg_keys")
							.values({
								id: uuidv4(),
								org_id,
								user_id,
								name,
								email,
								fingerprint,
								key_id: keyId,
								algorithm,
								key_size: algorithm === "rsa" ? (key_size || 4096) : null,
								public_key: publicKey,
								private_key_ref: privateKeyRef,
								usage_flags: new JsonValue(usage_flags),
								trust_level: "ultimate",
								expires_at: expiresAt,
								is_default: is_default || false,
								status: "active",
								supersedes_gpg_key_id: null,
								created_at: now,
								updated_at: now,
							})
							.returningAll()
							.executeTakeFirstOrThrow();
					});
					gpgKeyRow = result;
					gpgKeyId = result.id;
				},
				compensate: async () => {
					if (gpgKeyId) {
						const db = await DB.getInstance();
						await db.deleteFrom("gpg_keys").where("id", "=", gpgKeyId).execute();
					}
				},
			},
		]);

		await invalidateCache(CacheKeys.gpgKeysByOrg(org_id));

		return gpgKeyRow!;
	};

	public static importKey = async ({
		org_id,
		user_id,
		name,
		armored_public_key,
		armored_private_key,
		passphrase,
	}: {
		org_id: string;
		user_id: string;
		name: string;
		armored_public_key: string;
		armored_private_key?: string;
		passphrase?: string;
	}) => {
		if (!armored_private_key?.trim()) {
			throw new BusinessRuleError("GPG key import requires private key material");
		}

		const parsedPublic = await openpgp.readKey({ armoredKey: armored_public_key });
		const fingerprint = parsedPublic.getFingerprint().toUpperCase();
		const keyId = fingerprint.slice(-16);

		const primaryUser = await parsedPublic.getPrimaryUser();
		const email = primaryUser.user.userID?.email || "";

		const algorithmInfo = parsedPublic.getAlgorithmInfo();
		let algorithm: string;
		let keySize: number | null = null;
		if (algorithmInfo.algorithm === "rsaEncryptSign" || algorithmInfo.algorithm === "rsaSign") {
			algorithm = "rsa";
			keySize = "bits" in algorithmInfo ? (algorithmInfo.bits as number) : null;
		} else {
			const curve = "curve" in algorithmInfo ? (algorithmInfo.curve as string) : "curve25519";
			algorithm = `ecc-${curve}`;
		}

		const privateKeyRef = armored_private_key ? `vault:gpg:${org_id}:${fingerprint}` : "";
		const now = new Date();
		let importedGpgKey: Record<string, unknown> | undefined;
		let importedGpgKeyId: string | undefined;
		let reEncryptedArmor: string | undefined;
		let newPassphrase: string | undefined;

		const sagaSteps: Parameters<typeof runSaga<Record<string, never>>>[2] = [];

		if (armored_private_key) {
			newPassphrase = randomBytes(32).toString("hex");

			sagaSteps.push({
				name: "re-encrypt-key",
				execute: async () => {
					// Decrypt the original private key
					let parsedPrivate: openpgp.PrivateKey;
					try {
						parsedPrivate = await openpgp.readPrivateKey({ armoredKey: armored_private_key });
					} catch {
						throw new BusinessRuleError("Import key contains no private key material");
					}

					let decryptedKey: openpgp.PrivateKey;
					if (passphrase) {
						decryptedKey = await openpgp.decryptKey({
							privateKey: parsedPrivate,
							passphrase,
						});
					} else {
						decryptedKey = parsedPrivate;
					}

					// Re-encrypt with new passphrase
					const reEncrypted = await openpgp.encryptKey({
						privateKey: decryptedKey,
						passphrase: newPassphrase!,
					});
					reEncryptedArmor = reEncrypted.armor();
				},
			});

			sagaSteps.push({
				name: "vault-write",
				execute: async () => {
					await assertMemberVaultScope(user_id, org_id, GPG_VAULT_SCOPE_ID);
					const kms = await KMSClient.getInstance();
					const sessionToken = await getVaultSessionToken(user_id, org_id, "vault:write");
					const blob = JSON.stringify({ armored_private_key: reEncryptedArmor!, passphrase: newPassphrase! });
					await kms.vaultWrite(
						{
							orgId: org_id,
							scopeId: "gpg",
							entryType: "gpg",
							key: fingerprint,
							value: Buffer.from(blob, "utf-8"),
							createdBy: user_id,
						},
						sessionToken,
					);
				},
				compensate: async () => {
					await assertMemberVaultScope(user_id, org_id, GPG_VAULT_SCOPE_ID);
					const kms = await KMSClient.getInstance();
					const sessionToken = await getVaultSessionToken(user_id, org_id, "vault:delete");
					await kms.vaultDestroy(org_id, "gpg", "gpg", fingerprint, undefined, 0, sessionToken);
				},
			});
		}

		sagaSteps.push({
			name: "db-insert",
			execute: async () => {
				const db = await DB.getInstance();
				const result = await db
					.insertInto("gpg_keys")
					.values({
						id: uuidv4(),
						org_id,
						user_id,
						name,
						email,
						fingerprint,
						key_id: keyId,
						algorithm,
						key_size: keySize,
						public_key: armored_public_key,
						private_key_ref: privateKeyRef,
						usage_flags: new JsonValue(["sign", "encrypt"]),
						trust_level: "unknown",
						is_default: false,
						status: "active",
						supersedes_gpg_key_id: null,
						created_at: now,
						updated_at: now,
					})
					.returningAll()
					.executeTakeFirstOrThrow();
				importedGpgKey = result;
				importedGpgKeyId = result.id;
			},
			compensate: async () => {
				if (importedGpgKeyId) {
					const db = await DB.getInstance();
					await db.deleteFrom("gpg_keys").where("id", "=", importedGpgKeyId).execute();
				}
			},
		});

		await runSaga("importGpgKey", {}, sagaSteps);

		await invalidateCache(CacheKeys.gpgKeysByOrg(org_id));

		return importedGpgKey!;
	};

	// Perf note (#59): cacheAside is not used for listKeys because the endpoint
	// is paginated. Single-key reads (getKey) are cached instead.
	public static listKeys = async (org_id: string, page = 1, per_page = 50) => {
		const db = await DB.getInstance();
		return db
			.selectFrom("gpg_keys")
			.select([
				"id", "org_id", "user_id", "name", "email", "fingerprint",
				"key_id", "algorithm", "key_size", "usage_flags", "trust_level",
				"status", "expires_at", "revoked_at", "is_default", "supersedes_gpg_key_id", "created_at", "updated_at",
			])
			.where("org_id", "=", org_id)
			.orderBy("created_at", "desc")
			.limit(per_page)
			.offset((page - 1) * per_page)
			.execute();
	};

	public static getKey = async (id: string, org_id: string) => {
		return cacheAside(CacheKeys.gpgKey(id), CacheTTL.SHORT, async () => {
			const db = await DB.getInstance();
			return orNotFound(
				db
					.selectFrom("gpg_keys")
					.selectAll()
					.where("id", "=", id)
					.where("org_id", "=", org_id)
					.executeTakeFirstOrThrow(),
				"GPG Key",
				id,
			);
		});
	};

	public static exportPublicKey = async (id: string, org_id: string) => {
		const key = await this.getKey(id, org_id);
		return {
			public_key: key.public_key,
			fingerprint: key.fingerprint,
		};
	};

	public static deleteKey = async (id: string, org_id: string, user_id: string) => {
		const key = await GpgKeyService.getKey(id, org_id);

		await runSaga("deleteGpgKey", {}, [
			{
				name: "vault-delete",
				execute: async () => {
					if (key.private_key_ref) {
						const parsed = parsePrivateKeyRef(key.private_key_ref);
						if (parsed) {
							await assertMemberVaultScope(user_id, parsed.orgId, GPG_VAULT_SCOPE_ID);
							const kms = await KMSClient.getInstance();
							const sessionToken = await getVaultSessionToken(user_id, parsed.orgId, "vault:delete");
							await kms.vaultDestroy(parsed.orgId, "gpg", "gpg", parsed.fingerprint, undefined, 0, sessionToken);
						}
					}
				},
			},
			{
				name: "db-delete",
				execute: async () => {
					const db = await DB.getInstance();
					await db
						.deleteFrom("gpg_keys")
						.where("id", "=", id)
						.where("org_id", "=", org_id)
						.executeTakeFirstOrThrow();
				},
			},
		]);

		// Note: gpgKeysByOrg list is not cached (paginated endpoint), so only invalidate the single-item cache.
		await invalidateCache(CacheKeys.gpgKey(id));
	};

	public static revokeKey = async (id: string, org_id: string, reason?: string) => {
		const db = await DB.getInstance();
		const now = new Date();

		await db
			.updateTable("gpg_keys")
			.set({
				revoked_at: now,
				revocation_reason: reason || null,
				status: "revoked",
				updated_at: now,
			})
			.where("id", "=", id)
			.where("org_id", "=", org_id)
			.execute();

		// Note: gpgKeysByOrg list is not cached (paginated endpoint), so only invalidate the single-item cache.
		await invalidateCache(CacheKeys.gpgKey(id));

		return this.getKey(id, org_id);
	};

	public static updateTrustLevel = async (id: string, org_id: string, trust_level: string) => {
		const db = await DB.getInstance();

		await db
			.updateTable("gpg_keys")
			.set({
				trust_level,
				updated_at: new Date(),
			})
			.where("id", "=", id)
			.where("org_id", "=", org_id)
			.execute();

		// Note: gpgKeysByOrg list is not cached (paginated endpoint), so only invalidate the single-item cache.
		await invalidateCache(CacheKeys.gpgKey(id));

		return this.getKey(id, org_id);
	};

	public static signData = async (
		gpg_key_id: string,
		org_id: string,
		user_id: string,
		data: string,
		mode: "binary" | "text" | "clearsign",
		detached: boolean,
	) => {
		const key = await this.getKey(gpg_key_id, org_id);

		if (key.revoked_at) {
			throw new BusinessRuleError("Cannot sign with a revoked key");
		}
		if (!key.private_key_ref) {
			throw new BusinessRuleError("No private key available for signing");
		}

		// Retrieve private key + passphrase from VaultService as a JSON blob
		const parsed = parsePrivateKeyRef(key.private_key_ref);
		if (!parsed) {
			throw new NotFoundError("Private key reference", key.private_key_ref);
		}

		await assertMemberVaultScope(user_id, parsed.orgId, GPG_VAULT_SCOPE_ID);
		const kms = await KMSClient.getInstance();
		const sessionToken = await getVaultSessionToken(user_id, parsed.orgId, "vault:read");
		const result = await kms.vaultRead(
			{ orgId: parsed.orgId, scopeId: "gpg", entryType: "gpg", key: parsed.fingerprint, clientSideDecrypt: false },
			sessionToken,
		);

		const gpgData = JSON.parse(result.encryptedValue.toString("utf-8")) as {
			armored_private_key: string;
			passphrase: string;
		};

		// Decrypt the private key
		const privateKey = await openpgp.decryptKey({
			privateKey: await openpgp.readPrivateKey({ armoredKey: gpgData.armored_private_key }),
			passphrase: gpgData.passphrase,
		});

		const messageData = Buffer.from(data, "base64");

		let signature: string;

		if (mode === "clearsign") {
			const message = await openpgp.createCleartextMessage({ text: messageData.toString("utf-8") });
			signature = await openpgp.sign({
				message,
				signingKeys: privateKey,
				format: "armored",
			}) as string;
		} else {
			const message = mode === "text"
				? await openpgp.createMessage({ text: messageData.toString("utf-8") })
				: await openpgp.createMessage({ binary: messageData });

			if (detached) {
				signature = await openpgp.sign({
					message,
					signingKeys: privateKey,
					detached: true,
					format: "armored",
				}) as string;
			} else {
				signature = await openpgp.sign({
					message,
					signingKeys: privateKey,
					format: "armored",
				}) as string;
			}
		}

		return {
			signature,
			key_id: key.id,
			fingerprint: key.fingerprint,
		};
	};

	public static verifySignature = async (
		data: string,
		signatureArmored: string,
		gpg_key_id: string | undefined,
		org_id: string,
	) => {
		const db = await DB.getInstance();

		// Load public key(s) to verify against
		let publicKeys: openpgp.Key[];
		if (gpg_key_id) {
			const key = await this.getKey(gpg_key_id, org_id);
			publicKeys = [await openpgp.readKey({ armoredKey: key.public_key })];
		} else {
			// Try all org keys
			const keys = await this.listKeys(org_id);
			publicKeys = await Promise.all(
				keys.map(async (k) => {
					const fullKey = await this.getKey(k.id, org_id);
					return openpgp.readKey({ armoredKey: fullKey.public_key });
				}),
			);
		}

		if (publicKeys.length === 0) {
			return { valid: false, signer_fingerprint: null, signer_key_id: null };
		}

		try {
			const messageData = Buffer.from(data, "base64");

			// Try clearsign verification first
			let verification;
			try {
				const cleartextMessage = await openpgp.readCleartextMessage({ cleartextMessage: signatureArmored });
				verification = await openpgp.verify({
					message: cleartextMessage,
					verificationKeys: publicKeys,
				});
			} catch {
				// Try detached signature verification
				const message = await openpgp.createMessage({ binary: messageData });
				const signature = await openpgp.readSignature({ armoredSignature: signatureArmored });
				verification = await openpgp.verify({
					message,
					signature,
					verificationKeys: publicKeys,
				});
			}

			const { verified, keyID } = verification.signatures[0];
			await verified;

			const signerKeyId = keyID.toHex().toUpperCase();

			// Find matching key
			let signerFingerprint: string | null = null;
			let signerDbKeyId: string | null = null;
			if (gpg_key_id) {
				const key = await this.getKey(gpg_key_id, org_id);
				signerFingerprint = key.fingerprint;
				signerDbKeyId = key.id;
			} else {
				const keys = await db
					.selectFrom("gpg_keys")
					.select(["id", "fingerprint", "key_id"])
					.where("org_id", "=", org_id)
					.execute();
				const match = keys.find((k) => k.key_id === signerKeyId || k.fingerprint.endsWith(signerKeyId));
				if (match) {
					signerFingerprint = match.fingerprint;
					signerDbKeyId = match.id;
				}
			}

			return {
				valid: true,
				signer_fingerprint: signerFingerprint,
				signer_key_id: signerDbKeyId,
			};
		} catch {
			return { valid: false, signer_fingerprint: null, signer_key_id: null };
		}
	};

	public static rotateKey = async ({
		id,
		org_id,
		user_id,
		name,
		email,
		algorithm,
		key_size,
		expires_in_days,
		revoke_previous,
		set_new_default,
	}: {
		id: string;
		org_id: string;
		user_id: string;
		name?: string;
		email?: string;
		algorithm?: GpgAlgorithm;
		key_size?: number;
		expires_in_days?: number;
		revoke_previous: boolean;
		set_new_default: boolean;
	}) => {
		const key = await this.getKey(id, org_id);
		const rotated = await this.generateKey({
			org_id,
			user_id,
			name: name || `${key.name} Rotated`,
			email: email || key.email,
			algorithm: algorithm || (key.algorithm as GpgAlgorithm),
			key_size: key_size || key.key_size || undefined,
			usage_flags: key.usage_flags,
			expires_in_days,
			is_default: set_new_default,
		});

		const db = await DB.getInstance();
		await db
			.updateTable("gpg_keys")
			.set({
				supersedes_gpg_key_id: id,
				updated_at: new Date(),
			})
			.where("id", "=", rotated.id as string)
			.execute();

		await db
			.updateTable("gpg_keys")
			.set({
				status: revoke_previous ? "superseded" : key.status,
				is_default: set_new_default ? false : key.is_default,
				updated_at: new Date(),
			})
			.where("id", "=", id)
			.execute();
		await invalidateCache(CacheKeys.gpgKey(id));

		if (revoke_previous) {
			await this.revokeKey(id, org_id, "Superseded by rotated key");
			await db
				.updateTable("gpg_keys")
				.set({
					status: "superseded",
					updated_at: new Date(),
				})
				.where("id", "=", id)
				.execute();
			await invalidateCache(CacheKeys.gpgKey(id));
		}

		return this.getKey(rotated.id as string, org_id);
	};

	public static extendExpiry = async (id: string, org_id: string, expiresInDays: number) => {
		const key = await this.getKey(id, org_id);
		if (key.revoked_at) {
			throw new BusinessRuleError("Cannot extend expiry for a revoked key.");
		}

		const expiresAt = new Date(Date.now() + expiresInDays*24*60*60*1000);
		const db = await DB.getInstance();
		await db
			.updateTable("gpg_keys")
			.set({
				expires_at: expiresAt,
				status: "active",
				updated_at: new Date(),
			})
			.where("id", "=", id)
			.execute();

		await invalidateCache(CacheKeys.gpgKey(id));
		return this.getKey(id, org_id);
	};
}
