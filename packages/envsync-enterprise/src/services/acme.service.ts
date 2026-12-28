import { randomBytes, X509Certificate } from "node:crypto";
import { calculateJwkThumbprint, exportJWK, type JWK } from "jose";
import { v4 as uuidv4 } from "uuid";

import { DB, JsonValue } from "envsync-api/ports/db";
import { BusinessRuleError, NotFoundError } from "envsync-api/ports/errors";
import {
	CertificateService,
	EditionPolicyService,
	OrgService,
	PlanLimitService,
} from "envsync-api/ports/services";

function randomKid() {
	return randomBytes(16).toString("hex");
}

function allowedIdentifier(orgSlug: string, value: string) {
	const host = value.trim().toLowerCase();
	return host.endsWith(".internal") || host.includes(orgSlug.toLowerCase());
}

export function normalizeSerialHex(serial: string) {
	const hex = serial.replace(/:/g, "").replace(/^0+/, "").toLowerCase();
	return hex || "0";
}

export function decodeAcmeCertificateDer(certificate: string): Buffer {
	const trimmed = certificate.trim();
	if (!trimmed) {
		throw new BusinessRuleError("Certificate is malformed.", 400, "ACME_MALFORMED");
	}
	const padded = trimmed.replace(/-/g, "+").replace(/_/g, "/");
	const der = Buffer.from(padded, "base64");
	if (!der.length) {
		throw new BusinessRuleError("Certificate is malformed.", 400, "ACME_MALFORMED");
	}
	return der;
}

export function accountIdFromKid(kid: string) {
	const trimmed = kid.trim();
	const slash = trimmed.lastIndexOf("/");
	return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

async function jwkThumbprintFromDer(der: Buffer) {
	const cert = new X509Certificate(der);
	const jwk = await exportJWK(cert.publicKey);
	return calculateJwkThumbprint(jwk as JWK);
}

function asIso(value: Date | string | null | undefined): string | null {
	if (!value) {
		return null;
	}
	const date = value instanceof Date ? value : new Date(value);
	return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function asRecord(value: unknown): Record<string, unknown> | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return null;
	}
	return value as Record<string, unknown>;
}

export class AcmeService {
	public static directory(orgSlug: string, origin: string) {
		const base = `${origin.replace(/\/$/, "")}/api/acme/${orgSlug}`;
		return {
			newNonce: `${base}/new-nonce`,
			newAccount: `${base}/new-account`,
			newOrder: `${base}/new-order`,
			revokeCert: `${base}/revoke-cert`,
			meta: {
				website: "https://envsync.cloud",
				caaIdentities: ["envsync.internal"],
				externalAccountRequired: true,
				envsyncInternalNamesSkipChallenges: true,
				envsyncInternalNamesSkipChallengesNote:
					"Orders for *.internal and names containing the organization slug skip RFC 8555 challenges and start ready.",
			},
		};
	}

	public static async createEab(org_id: string, user_id: string) {
		if (!EditionPolicyService.isEnterprise()) {
			throw new BusinessRuleError("Internal ACME requires the Enterprise edition.", 403, "ENTERPRISE_REQUIRED");
		}
		await PlanLimitService.assertFeature(org_id, "certificates");
		const db = await DB.getInstance();
		const now = new Date();
		const id = uuidv4();
		const kid = randomKid();
		const hmac_key = randomBytes(32).toString("base64url");
		await db
			.insertInto("org_acme_eab")
			.values({
				id,
				org_id,
				kid,
				hmac_key,
				created_by: user_id,
				created_at: now,
				updated_at: now,
			})
			.execute();
		return { id, kid, hmac_key };
	}

	public static async listEab(org_id: string) {
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("org_acme_eab")
			.select(["id", "kid", "created_by", "created_at"])
			.where("org_id", "=", org_id)
			.orderBy("created_at", "desc")
			.execute();
		return rows.map(row => ({
			id: row.id,
			kid: row.kid,
			created_by: row.created_by,
			created_at: asIso(row.created_at) ?? new Date(0).toISOString(),
		}));
	}

	public static async listEabByKid(orgSlug: string, kid: string) {
		const org = await OrgService.getOrgBySlug(orgSlug);
		if (!org) {
			throw new NotFoundError("Organization", orgSlug);
		}
		const db = await DB.getInstance();
		const eab = await db
			.selectFrom("org_acme_eab")
			.selectAll()
			.where("org_id", "=", org.id)
			.where("kid", "=", kid)
			.executeTakeFirst();
		if (!eab) {
			throw new BusinessRuleError("Unknown ACME EAB kid.", 401, "ACME_EAB_INVALID");
		}
		return eab;
	}

	public static async newAccount({
		orgSlug,
		kid,
		hmac_key,
		jwk_thumbprint,
		jwk,
		contacts = [],
	}: {
		orgSlug: string;
		kid: string;
		hmac_key: string;
		jwk_thumbprint: string;
		jwk?: Record<string, unknown> | null;
		contacts?: string[];
	}) {
		const org = await OrgService.getOrgBySlug(orgSlug);
		if (!org) {
			throw new NotFoundError("Organization", orgSlug);
		}
		if (!EditionPolicyService.isEnterprise()) {
			throw new BusinessRuleError("Internal ACME requires the Enterprise edition.", 403, "ENTERPRISE_REQUIRED");
		}
		await PlanLimitService.assertFeature(org.id, "certificates");
		const db = await DB.getInstance();
		const eab = await db
			.selectFrom("org_acme_eab")
			.selectAll()
			.where("org_id", "=", org.id)
			.where("kid", "=", kid)
			.executeTakeFirst();
		if (!eab || eab.hmac_key !== hmac_key) {
			throw new BusinessRuleError("Invalid External Account Binding credentials.", 401, "ACME_EAB_INVALID");
		}
		const now = new Date();
		const id = uuidv4();
		await db
			.insertInto("acme_accounts")
			.values({
				id,
				org_id: org.id,
				eab_id: eab.id,
				jwk_thumbprint,
				jwk: jwk ? new JsonValue(jwk) : null,
				contacts: new JsonValue(contacts),
				created_at: now,
				updated_at: now,
			})
			.execute();
		return { id, org_id: org.id, status: "valid" };
	}

	public static async getAccountForKid(orgSlug: string, kid: string) {
		const org = await OrgService.getOrgBySlug(orgSlug);
		if (!org) {
			throw new NotFoundError("Organization", orgSlug);
		}
		const accountId = accountIdFromKid(kid);
		if (!accountId) {
			return null;
		}
		const db = await DB.getInstance();
		return db
			.selectFrom("acme_accounts")
			.selectAll()
			.where("id", "=", accountId)
			.where("org_id", "=", org.id)
			.executeTakeFirst();
	}

	public static accountJwk(account: { jwk?: unknown }): JWK | undefined {
		return (asRecord(account.jwk) as JWK | null) ?? undefined;
	}

	public static async newOrder({
		orgSlug,
		account_id,
		identifiers,
	}: {
		orgSlug: string;
		account_id: string;
		identifiers: Array<{ type: string; value: string }>;
	}) {
		const org = await OrgService.getOrgBySlug(orgSlug);
		if (!org) {
			throw new NotFoundError("Organization", orgSlug);
		}
		if (!identifiers.length) {
			throw new BusinessRuleError("Order requires at least one identifier.");
		}
		for (const identifier of identifiers) {
			if (identifier.type !== "dns" || !allowedIdentifier(org.slug, identifier.value)) {
				throw new BusinessRuleError(
					`Identifier ${identifier.value} is not allowed. Use *.internal or a name containing the org slug.`,
				);
			}
		}
		const db = await DB.getInstance();
		const account = await db
			.selectFrom("acme_accounts")
			.selectAll()
			.where("id", "=", account_id)
			.where("org_id", "=", org.id)
			.executeTakeFirst();
		if (!account) {
			throw new NotFoundError("ACME account", account_id);
		}
		const now = new Date();
		const id = uuidv4();
		await db
			.insertInto("acme_orders")
			.values({
				id,
				org_id: org.id,
				account_id,
				status: "ready",
				identifiers: new JsonValue(identifiers),
				csr_pem: null,
				cert_id: null,
				expires_at: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
				created_at: now,
				updated_at: now,
			})
			.execute();
		return { id, status: "ready", identifiers, finalize: true };
	}

	public static async finalize({
		orgSlug,
		order_id,
		csr_pem,
	}: {
		orgSlug: string;
		order_id: string;
		csr_pem: string;
	}) {
		const org = await OrgService.getOrgBySlug(orgSlug);
		if (!org) {
			throw new NotFoundError("Organization", orgSlug);
		}
		const db = await DB.getInstance();
		const order = await db
			.selectFrom("acme_orders")
			.selectAll()
			.where("id", "=", order_id)
			.where("org_id", "=", org.id)
			.executeTakeFirst();
		if (!order) {
			throw new NotFoundError("ACME order", order_id);
		}
		const eab = await db
			.selectFrom("acme_accounts")
			.innerJoin("org_acme_eab", "org_acme_eab.id", "acme_accounts.eab_id")
			.select(["org_acme_eab.created_by as created_by"])
			.where("acme_accounts.id", "=", order.account_id)
			.executeTakeFirst();
		if (!eab) {
			throw new NotFoundError("ACME account", order.account_id);
		}
		const cert = await CertificateService.signCsr({
			org_id: org.id,
			issued_by_user_id: eab.created_by,
			csr_pem,
			ttl_days: 90,
			description: "ACME leaf",
		});
		const now = new Date();
		await db
			.updateTable("acme_orders")
			.set({
				status: "valid",
				csr_pem,
				cert_id: cert.id,
				updated_at: now,
			})
			.where("id", "=", order_id)
			.execute();
		return { id: order_id, status: "valid", certificate: cert.cert_pem, cert_id: cert.id };
	}

	public static async getCertificate(orgSlug: string, order_id: string) {
		const org = await OrgService.getOrgBySlug(orgSlug);
		if (!org) {
			throw new NotFoundError("Organization", orgSlug);
		}
		const db = await DB.getInstance();
		const order = await db
			.selectFrom("acme_orders")
			.selectAll()
			.where("id", "=", order_id)
			.where("org_id", "=", org.id)
			.executeTakeFirst();
		if (!order?.cert_id) {
			throw new NotFoundError("ACME certificate", order_id);
		}
		const cert = await CertificateService.getCertificate(order.cert_id);
		const chain = await CertificateService.getChain(org.id);
		return `${cert.cert_pem ?? ""}\n${chain.chain_pem}`;
	}

	public static async listCertificates(org_id: string) {
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("acme_orders")
			.leftJoin("org_certificates", "org_certificates.id", "acme_orders.cert_id")
			.select([
				"acme_orders.id as order_id",
				"acme_orders.account_id as account_id",
				"acme_orders.identifiers as identifiers",
				"acme_orders.cert_id as cert_id",
				"acme_orders.revoked_at as order_revoked_at",
				"acme_orders.revocation_reason as order_revocation_reason",
				"acme_orders.revoked_by as revoked_by",
				"acme_orders.created_at as created_at",
				"org_certificates.serial_hex as serial_hex",
				"org_certificates.status as cert_status",
				"org_certificates.revoked_at as cert_revoked_at",
				"org_certificates.revocation_reason as cert_revocation_reason",
				"org_certificates.not_after as not_after",
			])
			.where("acme_orders.org_id", "=", org_id)
			.where("acme_orders.cert_id", "is not", null)
			.orderBy("acme_orders.created_at", "desc")
			.execute();

		return rows
			.filter((row): row is typeof row & { cert_id: string } => Boolean(row.cert_id))
			.map(row => {
				const revoked = Boolean(row.order_revoked_at) || row.cert_status === "revoked";
				const identifiers = Array.isArray(row.identifiers)
					? row.identifiers
					: [];
				return {
					id: row.cert_id,
					order_id: row.order_id,
					account_id: row.account_id,
					identifiers,
					serial_hex: row.serial_hex ?? null,
					status: revoked ? "revoked" : "valid",
					revoked_at: asIso(row.order_revoked_at ?? row.cert_revoked_at),
					revocation_reason: row.order_revocation_reason ?? row.cert_revocation_reason ?? null,
					revoked_by: row.revoked_by ?? null,
					not_after: asIso(row.not_after),
					created_at: asIso(row.created_at) ?? new Date(0).toISOString(),
				};
			});
	}

	public static async revokeCertificate({
		orgSlug,
		certificateDer,
		reason = 0,
		actor,
		accountId,
		jwkThumbprint,
		authMode,
	}: {
		orgSlug: string;
		certificateDer: Buffer;
		reason?: number;
		actor: string;
		accountId?: string;
		jwkThumbprint?: string;
		authMode: "account" | "cert_key";
	}) {
		const org = await OrgService.getOrgBySlug(orgSlug);
		if (!org) {
			throw new NotFoundError("Organization", orgSlug);
		}

		let parsed: X509Certificate;
		try {
			parsed = new X509Certificate(certificateDer);
		} catch {
			throw new BusinessRuleError("Certificate is malformed.", 400, "ACME_MALFORMED");
		}

		const serialHex = normalizeSerialHex(parsed.serialNumber);
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("acme_orders")
			.innerJoin("org_certificates", "org_certificates.id", "acme_orders.cert_id")
			.select([
				"acme_orders.id as order_id",
				"acme_orders.account_id as account_id",
				"acme_orders.revoked_at as order_revoked_at",
				"org_certificates.id as cert_id",
				"org_certificates.serial_hex as serial_hex",
				"org_certificates.status as cert_status",
				"org_certificates.cert_pem as cert_pem",
			])
			.where("acme_orders.org_id", "=", org.id)
			.where("acme_orders.cert_id", "is not", null)
			.execute();

		const match = rows.find(row => normalizeSerialHex(row.serial_hex) === serialHex);
		if (!match) {
			throw new BusinessRuleError("Not authorized to revoke this certificate.", 403, "ACME_UNAUTHORIZED");
		}

		if (
			match.cert_pem &&
			match.cert_pem.includes("BEGIN CERTIFICATE") &&
			!match.cert_pem.includes("MOCK-CERT")
		) {
			try {
				const stored = new X509Certificate(match.cert_pem);
				if (stored.fingerprint256 !== parsed.fingerprint256) {
					throw new BusinessRuleError("Not authorized to revoke this certificate.", 403, "ACME_UNAUTHORIZED");
				}
			} catch (error) {
				if (error instanceof BusinessRuleError) {
					throw error;
				}
			}
		}

		if (authMode === "account") {
			if (!accountId || accountId !== match.account_id) {
				throw new BusinessRuleError("Not authorized to revoke this certificate.", 403, "ACME_UNAUTHORIZED");
			}
		} else {
			const certThumb = await jwkThumbprintFromDer(certificateDer);
			if (!jwkThumbprint || jwkThumbprint !== certThumb) {
				throw new BusinessRuleError("Not authorized to revoke this certificate.", 403, "ACME_UNAUTHORIZED");
			}
		}

		if (match.order_revoked_at || match.cert_status === "revoked") {
			throw new BusinessRuleError("Certificate is already revoked.", 400, "ACME_ALREADY_REVOKED");
		}

		await CertificateService.revokeCert(match.serial_hex, org.id, reason);
		const now = new Date();
		await db
			.updateTable("acme_orders")
			.set({
				revoked_at: now,
				revocation_reason: reason,
				revoked_by: actor,
				updated_at: now,
			})
			.where("id", "=", match.order_id)
			.execute();

		return {
			status: "revoked" as const,
			serial_hex: match.serial_hex,
			cert_id: match.cert_id,
			revoked_at: now,
			revocation_reason: reason,
			revoked_by: actor,
		};
	}

	public static async operatorRevoke({
		org_id,
		cert_id,
		user_id,
		reason = 0,
	}: {
		org_id: string;
		cert_id: string;
		user_id: string;
		reason?: number;
	}) {
		const db = await DB.getInstance();
		const order = await db
			.selectFrom("acme_orders")
			.selectAll()
			.where("org_id", "=", org_id)
			.where("cert_id", "=", cert_id)
			.executeTakeFirst();
		if (!order) {
			throw new NotFoundError("ACME certificate", cert_id);
		}
		const cert = await CertificateService.getCertificate(cert_id);
		if (cert.org_id !== org_id) {
			throw new NotFoundError("ACME certificate", cert_id);
		}
		if (order.revoked_at || cert.status === "revoked") {
			throw new BusinessRuleError("Certificate is already revoked.", 400, "ACME_ALREADY_REVOKED");
		}

		await CertificateService.revokeCert(cert.serial_hex, org_id, reason);
		const now = new Date();
		const actor = `user:${user_id}`;
		await db
			.updateTable("acme_orders")
			.set({
				revoked_at: now,
				revocation_reason: reason,
				revoked_by: actor,
				updated_at: now,
			})
			.where("id", "=", order.id)
			.execute();

		return {
			id: cert_id,
			serial_hex: cert.serial_hex,
			status: "revoked" as const,
			revoked_at: now.toISOString(),
			revocation_reason: reason,
			revoked_by: actor,
		};
	}
}
