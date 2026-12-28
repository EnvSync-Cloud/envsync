import type { Context } from "hono";
import type { JWK } from "jose";

import { BusinessRuleError } from "envsync-api/ports/errors";

import {
	decodeAcmeProtected,
	issueAcmeNonce,
	verifyAcmeJws,
	verifyEab,
	type AcmeJws,
} from "../services/acme-jws";
import { AcmeService, decodeAcmeCertificateDer } from "../services/acme.service";

function withNonce(c: Context) {
	c.header("Replay-Nonce", issueAcmeNonce());
	c.header("Cache-Control", "no-store");
}

async function readAcmeJws(c: Context): Promise<AcmeJws> {
	const body = (await c.req.json()) as AcmeJws;
	if (!body?.protected || !body.payload || !body.signature) {
		throw new BusinessRuleError("ACME requests must be flattened JWS (application/jose+json).", 400, "ACME_JWS_REQUIRED");
	}
	return body;
}

function acmeProblem(
	c: Context,
	error: unknown,
): Response | null {
	const nonceError = error instanceof Error && error.message.includes("nonce");
	if (nonceError) {
		c.header("Retry-After", "0");
		c.header("Content-Type", "application/problem+json");
		return c.json({ type: "urn:ietf:params:acme:error:badNonce", detail: error.message, status: 400 }, 400);
	}
	if (error instanceof BusinessRuleError) {
		if (error.code === "ACME_ALREADY_REVOKED") {
			c.header("Content-Type", "application/problem+json");
			return c.json(
				{ type: "urn:ietf:params:acme:error:alreadyRevoked", detail: error.message, status: 400 },
				400,
			);
		}
		if (error.code === "ACME_UNAUTHORIZED") {
			c.header("Content-Type", "application/problem+json");
			return c.json(
				{ type: "urn:ietf:params:acme:error:unauthorized", detail: error.message, status: 403 },
				403,
			);
		}
		if (error.code === "ACME_MALFORMED" || error.code === "ACME_JWS_REQUIRED") {
			c.header("Content-Type", "application/problem+json");
			return c.json({ type: "urn:ietf:params:acme:error:malformed", detail: error.message, status: 400 }, 400);
		}
	}
	return null;
}

export class AcmeController {
	public static readonly directory = async (c: Context) => {
		const orgSlug = c.req.param("orgSlug");
		const origin = new URL(c.req.url).origin;
		withNonce(c);
		return c.json(AcmeService.directory(orgSlug, origin));
	};

	public static readonly newNonce = async (c: Context) => {
		withNonce(c);
		return c.body(null, 204);
	};

	public static readonly createEab = async (c: Context) => {
		const org_id = c.get("org_id");
		const user_id = c.get("user_id");
		const eab = await AcmeService.createEab(org_id, user_id);
		return c.json(eab, 201);
	};

	public static readonly listEab = async (c: Context) => {
		const org_id = c.get("org_id");
		const keys = await AcmeService.listEab(org_id);
		return c.json(keys, 200);
	};

	public static readonly listCertificates = async (c: Context) => {
		const org_id = c.get("org_id");
		const certs = await AcmeService.listCertificates(org_id);
		return c.json(certs, 200);
	};

	public static readonly operatorRevoke = async (c: Context) => {
		const org_id = c.get("org_id");
		const user_id = c.get("user_id");
		const { id } = c.req.valid("param" as never) as { id: string };
		const body = c.req.valid("json" as never) as { reason?: number };
		const result = await AcmeService.operatorRevoke({
			org_id,
			cert_id: id,
			user_id,
			reason: typeof body.reason === "number" ? body.reason : 0,
		});
		return c.json(result, 200);
	};

	public static readonly newAccount = async (c: Context) => {
		const orgSlug = c.req.param("orgSlug");
		withNonce(c);
		const jws = await readAcmeJws(c);
		let verified: Awaited<ReturnType<typeof verifyAcmeJws>>;
		try {
			verified = await verifyAcmeJws(jws);
		} catch (error) {
			const problem = acmeProblem(c, error);
			if (problem) return problem;
			throw error;
		}
		const eab = verified.payload.externalAccountBinding as AcmeJws | undefined;
		if (!eab) {
			throw new BusinessRuleError("External Account Binding is required.", 400, "ACME_EAB_REQUIRED");
		}
		const eabHeader = JSON.parse(Buffer.from(eab.protected.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")) as { kid?: string };
		const kid = eabHeader.kid ?? "";
		const eabKeys = await AcmeService.listEabByKid(orgSlug, kid);
		verifyEab(eab, eabKeys.hmac_key, kid);
		const contacts = Array.isArray(verified.payload.contact) ? (verified.payload.contact as string[]) : [];
		const account = await AcmeService.newAccount({
			orgSlug,
			kid,
			hmac_key: eabKeys.hmac_key,
			jwk_thumbprint: verified.thumbprint,
			jwk: verified.jwk as Record<string, unknown>,
			contacts,
		});
		return c.json(account, 201);
	};

	public static readonly newOrder = async (c: Context) => {
		const orgSlug = c.req.param("orgSlug");
		withNonce(c);
		const jws = await readAcmeJws(c);
		const verified = await verifyAcmeJws(jws);
		const order = await AcmeService.newOrder({
			orgSlug,
			account_id: String(verified.payload.account_id ?? verified.header.kid ?? ""),
			identifiers: (verified.payload.identifiers ?? []) as Array<{ type: string; value: string }>,
		});
		return c.json(order, 201);
	};

	public static readonly finalize = async (c: Context) => {
		const orgSlug = c.req.param("orgSlug");
		const order_id = c.req.param("orderId");
		withNonce(c);
		const jws = await readAcmeJws(c);
		const verified = await verifyAcmeJws(jws);
		const csrDer = typeof verified.payload.csr === "string" ? verified.payload.csr : "";
		const csr_pem = csrDer.includes("BEGIN")
			? csrDer
			: `-----BEGIN CERTIFICATE REQUEST-----\n${csrDer}\n-----END CERTIFICATE REQUEST-----`;
		const result = await AcmeService.finalize({
			orgSlug,
			order_id,
			csr_pem,
		});
		return c.json(result, 200);
	};

	public static readonly certificate = async (c: Context) => {
		const orgSlug = c.req.param("orgSlug");
		const order_id = c.req.param("orderId");
		withNonce(c);
		const pem = await AcmeService.getCertificate(orgSlug, order_id);
		return c.text(pem, 200, { "Content-Type": "application/pem-certificate-chain" });
	};

	public static readonly revokeCert = async (c: Context) => {
		const orgSlug = c.req.param("orgSlug");
		withNonce(c);
		try {
			const jws = await readAcmeJws(c);
			const header = decodeAcmeProtected(jws.protected);
			const kid = typeof header.kid === "string" ? header.kid : "";
			let verified: Awaited<ReturnType<typeof verifyAcmeJws>>;
			let authMode: "account" | "cert_key";
			let accountId: string | undefined;
			if (kid) {
				authMode = "account";
				const account = await AcmeService.getAccountForKid(orgSlug, kid);
				const accountJwk = account ? AcmeService.accountJwk(account) : undefined;
				if (!account || !accountJwk) {
					throw new BusinessRuleError("Not authorized to revoke this certificate.", 403, "ACME_UNAUTHORIZED");
				}
				verified = await verifyAcmeJws(jws, accountJwk as JWK);
				accountId = account.id;
			} else if (header.jwk) {
				authMode = "cert_key";
				verified = await verifyAcmeJws(jws);
			} else {
				throw new BusinessRuleError("ACME JWS is missing a JWK or account kid.", 400, "ACME_MALFORMED");
			}

			const certificate = typeof verified.payload.certificate === "string" ? verified.payload.certificate : "";
			if (!certificate) {
				throw new BusinessRuleError("Certificate is malformed.", 400, "ACME_MALFORMED");
			}
			const reason = typeof verified.payload.reason === "number" ? verified.payload.reason : 0;
			await AcmeService.revokeCertificate({
				orgSlug,
				certificateDer: decodeAcmeCertificateDer(certificate),
				reason,
				actor: authMode === "account" ? `acme_account:${accountId}` : "acme_cert_key",
				accountId,
				jwkThumbprint: verified.thumbprint,
				authMode,
			});
			return c.body(null, 200);
		} catch (error) {
			const problem = acmeProblem(c, error);
			if (problem) return problem;
			throw error;
		}
	};
}
