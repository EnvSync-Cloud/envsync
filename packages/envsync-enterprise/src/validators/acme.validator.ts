import z from "zod";
import "zod-openapi/extend";

export const acmeEabCreatedResponseSchema = z
	.object({
		id: z.string().openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
		kid: z.string().openapi({ example: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6" }),
		hmac_key: z.string().openapi({ example: "base64url-hmac-key" }),
	})
	.openapi({ ref: "AcmeEabCreatedResponse" });

export const acmeEabListedItemSchema = z
	.object({
		id: z.string().openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
		kid: z.string().openapi({ example: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6" }),
		created_by: z.string().nullable().openapi({ example: "user_123" }),
		created_at: z.string().openapi({ example: "2026-12-28T00:00:00.000Z" }),
	})
	.openapi({ ref: "AcmeEabListedItem" });

export const acmeEabListResponseSchema = z
	.array(acmeEabListedItemSchema)
	.openapi({ ref: "AcmeEabListResponse" });

const acmeIdentifierSchema = z.object({
	type: z.string().openapi({ example: "dns" }),
	value: z.string().openapi({ example: "app.internal" }),
});

export const acmeCertificateResponseSchema = z
	.object({
		id: z.string().openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
		order_id: z.string().openapi({ example: "660e8400-e29b-41d4-a716-446655440000" }),
		account_id: z.string().openapi({ example: "770e8400-e29b-41d4-a716-446655440000" }),
		identifiers: z.array(acmeIdentifierSchema),
		serial_hex: z.string().nullable().openapi({ example: "aabbccddeeff0011" }),
		status: z.string().openapi({ example: "valid" }),
		revoked_at: z.string().nullable().openapi({ example: "2026-12-28T00:00:00.000Z" }),
		revocation_reason: z.number().int().nullable(),
		revoked_by: z.string().nullable(),
		not_after: z.string().nullable().openapi({ example: "2027-03-28T00:00:00.000Z" }),
		created_at: z.string().openapi({ example: "2026-12-28T00:00:00.000Z" }),
	})
	.openapi({ ref: "AcmeCertificateResponse" });

export const acmeCertificateListResponseSchema = z
	.array(acmeCertificateResponseSchema)
	.openapi({ ref: "AcmeCertificateListResponse" });

export const revokeAcmeCertificateParamSchema = z
	.object({
		id: z.string().min(1).openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
	})
	.openapi({ ref: "RevokeAcmeCertificateParam" });

export const revokeAcmeCertificateRequestSchema = z
	.object({
		reason: z.number().int().min(0).max(10).optional().openapi({ example: 0 }),
	})
	.openapi({ ref: "RevokeAcmeCertificateRequest" });

export const revokeAcmeCertificateResponseSchema = z
	.object({
		id: z.string(),
		serial_hex: z.string(),
		status: z.literal("revoked"),
		revoked_at: z.string().openapi({ example: "2026-12-28T00:00:00.000Z" }),
		revocation_reason: z.number().int(),
		revoked_by: z.string(),
	})
	.openapi({ ref: "RevokeAcmeCertificateResponse" });

export const publicAcmeDirectoryResponseSchema = z
	.object({
		newNonce: z.string(),
		newAccount: z.string(),
		newOrder: z.string(),
		revokeCert: z.string(),
		meta: z.object({
			website: z.string(),
			caaIdentities: z.array(z.string()),
			externalAccountRequired: z.boolean(),
			envsyncInternalNamesSkipChallenges: z.boolean().optional(),
			envsyncInternalNamesSkipChallengesNote: z.string().optional(),
		}),
	})
	.openapi({ ref: "PublicAcmeDirectory" });

export const publicAcmeAccountResponseSchema = z
	.object({
		id: z.string(),
		org_id: z.string(),
		status: z.string(),
	})
	.openapi({ ref: "PublicAcmeAccount" });

export const publicAcmeOrderResponseSchema = z
	.object({
		id: z.string(),
		status: z.string(),
		identifiers: z.array(acmeIdentifierSchema),
		finalize: z.boolean().optional(),
		certificate: z.string().optional(),
		cert_id: z.string().optional(),
	})
	.openapi({ ref: "PublicAcmeOrder" });
