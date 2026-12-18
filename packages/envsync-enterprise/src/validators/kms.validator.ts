import z from "zod";

import "zod-openapi/extend";

const kmsSourceEnum = z.enum(["managed", "aws-kms", "gcp-kms", "azure-kv"]);
const kmsStatusEnum = z.enum(["active", "pending", "rotating", "unavailable", "disabled"]);
const kmsJobKindEnum = z.enum(["kek_rewrap", "dek_rewrap", "detach_managed"]);
const kmsJobStatusEnum = z.enum(["pending", "running", "succeeded", "failed"]);

export const updateOrgKmsConfigRequestSchema = z
	.object({
		source: kmsSourceEnum.openapi({ example: "managed" }),
		key_ref: z.string().min(1).nullable().optional().openapi({ example: "arn:aws:kms:us-east-1:123:key/abc" }),
		region: z.string().min(1).nullable().optional().openapi({ example: "us-east-1" }),
		credential_secret_id: z.string().min(1).nullable().optional().openapi({ example: "secret_123" }),
	})
	.openapi({ ref: "UpdateOrgKmsConfigRequest" });

export const createOrgKmsCredentialRequestSchema = z
	.object({
		key: z.string().min(1).openapi({ example: "aws-kms-prod" }),
		value: z.string().min(1).openapi({ example: "AKIA..." }),
		description: z.string().nullable().optional().openapi({ example: "AWS access key for org CMK" }),
	})
	.openapi({ ref: "CreateOrgKmsCredentialRequest" });

export const orgKmsCredentialResponseSchema = z
	.object({
		id: z.string().openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
		org_id: z.string().openapi({ example: "org_123" }),
		key: z.string().openapi({ example: "aws-kms-prod" }),
		description: z.string().nullable().openapi({ example: "AWS access key for org CMK" }),
		configured: z.literal(true).openapi({ example: true }),
		revision: z.number().int().openapi({ example: 1 }),
		created_at: z.string().openapi({ example: "2026-09-13T00:00:00.000Z" }),
		updated_at: z.string().openapi({ example: "2026-09-13T00:00:00.000Z" }),
	})
	.openapi({ ref: "OrgKmsCredentialResponse" });

const credentialEditFields = {
	name: z.string().trim().min(1).openapi({ example: "aws-kms-prod" }),
	description: z.string().nullable().optional().openapi({ example: "Cloud credential for organization wrapping" }),
	value: z.string().optional(),
};

export const previewOrgKmsCredentialRequestSchema = z
	.object(credentialEditFields)
	.openapi({ ref: "PreviewOrgKmsCredentialRequest" });

export const commitOrgKmsCredentialRequestSchema = z
	.object({
		...credentialEditFields,
		revision: z.number().int().nonnegative().openapi({ example: 1 }),
	})
	.openapi({ ref: "CommitOrgKmsCredentialRequest" });

export const orgKmsCredentialParamSchema = z
	.object({
		id: z.string().min(1).openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
	})
	.openapi({ ref: "OrgKmsCredentialParam" });

const kmsCredentialFieldEnum = z.enum(["name", "description"]);

export const kmsCredentialFieldChangeSchema = z
	.object({
		field: kmsCredentialFieldEnum.openapi({ example: "name" }),
		before: z.string().nullable().openapi({ example: "aws-kms-prod" }),
		after: z.string().nullable().openapi({ example: "aws-kms-prod-renamed" }),
	})
	.openapi({ ref: "KmsCredentialFieldChange" });

export const previewOrgKmsCredentialResponseSchema = z
	.object({
		revision: z.number().int().openapi({ example: 1 }),
		before: orgKmsCredentialResponseSchema,
		after: orgKmsCredentialResponseSchema,
		diff: z.array(kmsCredentialFieldChangeSchema),
		value_change: z.enum(["value unchanged", "value changed"]).openapi({ example: "value unchanged" }),
		validation_code: z.string().nullable().openapi({ example: null }),
		validation_message: z.string().nullable().openapi({ example: null }),
	})
	.openapi({ ref: "PreviewOrgKmsCredentialResponse" });

export const commitOrgKmsCredentialResponseSchema = orgKmsCredentialResponseSchema
	.extend({
		value_change: z.enum(["value unchanged", "value changed"]).openapi({ example: "value changed" }),
	})
	.openapi({ ref: "CommitOrgKmsCredentialResponse" });

export const kmsCredentialEditConflictResponseSchema = z
	.object({
		error: z.string().openapi({ example: "KMS credential changed since it was loaded." }),
		code: z.literal("KMS_EDIT_CONFLICT").openapi({ example: "KMS_EDIT_CONFLICT" }),
		current: orgKmsCredentialResponseSchema,
	})
	.openapi({ ref: "KmsCredentialEditConflictResponse" });

export const orgKmsConfigResponseSchema = z
	.object({
		org_id: z.string().openapi({ example: "org_123" }),
		source: kmsSourceEnum.openapi({ example: "managed" }),
		status: kmsStatusEnum.openapi({ example: "active" }),
		key_ref: z.string().nullable().openapi({ example: null }),
		region: z.string().nullable().openapi({ example: null }),
		credential_secret_id: z.string().nullable().openapi({ example: null }),
		kek_version: z.number().int().openapi({ example: 1 }),
		last_verified_at: z.string().nullable().openapi({ example: null }),
		last_error: z.string().nullable().openapi({ example: null }),
		implicit: z.boolean().openapi({ example: true }),
		revision: z.number().int().openapi({ example: 1 }),
		credentials: z.array(orgKmsCredentialResponseSchema).optional(),
	})
	.openapi({ ref: "OrgKmsConfigResponse" });

const kmsConfigFieldEnum = z.enum(["source", "status", "key_ref", "region", "credential_secret_id"]);

export const kmsConfigFieldChangeSchema = z
	.object({
		field: kmsConfigFieldEnum.openapi({ example: "source" }),
		before: z.string().nullable().openapi({ example: "managed" }),
		after: z.string().nullable().openapi({ example: "aws-kms" }),
	})
	.openapi({ ref: "KmsConfigFieldChange" });

export const previewOrgKmsConfigResponseSchema = z
	.object({
		revision: z.number().int().openapi({ example: 1 }),
		before: orgKmsConfigResponseSchema,
		after: orgKmsConfigResponseSchema,
		diff: z.array(kmsConfigFieldChangeSchema),
		validation_code: z.string().nullable().openapi({ example: null }),
		validation_message: z.string().nullable().openapi({ example: null }),
	})
	.openapi({ ref: "PreviewOrgKmsConfigResponse" });

export const commitOrgKmsConfigRequestSchema = z
	.object({
		source: kmsSourceEnum.openapi({ example: "aws-kms" }),
		key_ref: z.string().min(1).nullable().optional().openapi({ example: "arn:aws:kms:us-east-1:123:key/abc" }),
		region: z.string().min(1).nullable().optional().openapi({ example: "us-east-1" }),
		credential_secret_id: z.string().min(1).nullable().optional().openapi({ example: "secret_123" }),
		revision: z.number().int().nonnegative().openapi({ example: 1 }),
	})
	.openapi({ ref: "CommitOrgKmsConfigRequest" });

export const kmsEditConflictResponseSchema = z
	.object({
		error: z.string().openapi({ example: "Organization KMS config changed since it was loaded." }),
		code: z.literal("KMS_EDIT_CONFLICT").openapi({ example: "KMS_EDIT_CONFLICT" }),
		current: orgKmsConfigResponseSchema,
	})
	.openapi({ ref: "KmsEditConflictResponse" });

export const orgKmsVerifyResponseSchema = z
	.object({
		ok: z.boolean().openapi({ example: true }),
		source: kmsSourceEnum.openapi({ example: "managed" }),
		status: kmsStatusEnum.openapi({ example: "active" }),
		last_verified_at: z.string().openapi({ example: "2026-09-13T00:00:00.000Z" }),
	})
	.openapi({ ref: "OrgKmsVerifyResponse" });

export const orgKmsJobResponseSchema = z
	.object({
		id: z.string().openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
		org_id: z.string().openapi({ example: "org_123" }),
		app_id: z.string().nullable().openapi({ example: null }),
		kind: kmsJobKindEnum.openapi({ example: "detach_managed" }),
		status: kmsJobStatusEnum.openapi({ example: "pending" }),
		progress: z.record(z.unknown()).openapi({ example: {} }),
		error_message: z.string().nullable().openapi({ example: null }),
		created_by: z.string().nullable().openapi({ example: "user_123" }),
		created_at: z.string().openapi({ example: "2026-09-13T00:00:00.000Z" }),
		updated_at: z.string().openapi({ example: "2026-09-13T00:00:00.000Z" }),
	})
	.openapi({ ref: "OrgKmsJobResponse" });

export const orgKmsAppKeyInfoSchema = z
	.object({
		app_id: z.string().openapi({ example: "app_123" }),
		name: z.string().openapi({ example: "api" }),
		key_version_id: z.string().nullable().openapi({ example: "kv-1" }),
		version: z.number().int().nullable().openapi({ example: 1 }),
		encryption_count: z.number().int().nullable().openapi({ example: 0 }),
		max_encryptions: z.number().int().nullable().openapi({ example: 0 }),
		status: z.string().openapi({ example: "active" }),
	})
	.openapi({ ref: "OrgKmsAppKeyInfo" });

export const orgKmsAppsResponseSchema = z
	.object({
		apps: z.array(orgKmsAppKeyInfoSchema),
	})
	.openapi({ ref: "OrgKmsAppsResponse" });

export const orgKmsJobParamSchema = z
	.object({
		id: z.string().min(1).openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
	})
	.openapi({ ref: "OrgKmsJobParam" });

export const orgKmsBreakGlassParamSchema = z
	.object({
		orgId: z.string().min(1).openapi({ example: "org_123" }),
	})
	.openapi({ ref: "OrgKmsBreakGlassParam" });

export const listKmsEditsQuerySchema = z
	.object({
		resource: z
			.enum(["config", "key", "secret", "org_kms_config", "kms_credential", "org_secret"])
			.openapi({ example: "config" }),
		id: z.string().min(1).openapi({ example: "org_123" }),
	})
	.openapi({ ref: "ListKmsEditsQuery" });

export const kmsHistoryFieldChangeSchema = z
	.object({
		field: z.string().optional().openapi({ example: "source" }),
		before: z.string().nullable().optional().openapi({ example: "managed" }),
		after: z.string().nullable().optional().openapi({ example: "aws-kms" }),
		rollback: z.literal(true).optional(),
	})
	.openapi({ ref: "KmsHistoryFieldChange" });

export const kmsHistoryEntrySchema = z
	.object({
		id: z.string().openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
		revision: z.number().int().openapi({ example: 2 }),
		actor: z.string().nullable().openapi({ example: "user_123" }),
		time: z.string().openapi({ example: "2026-12-15T00:00:00.000Z" }),
		field_changes: z.array(kmsHistoryFieldChangeSchema),
		restores_value: z.boolean().openapi({ example: false }),
	})
	.openapi({ ref: "KmsHistoryEntry" });

export const listKmsEditsResponseSchema = z
	.object({
		edits: z.array(kmsHistoryEntrySchema),
	})
	.openapi({ ref: "ListKmsEditsResponse" });

export const rollbackKmsEditParamSchema = z
	.object({
		id: z.string().uuid().openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
	})
	.openapi({ ref: "RollbackKmsEditParam" });

export const rollbackKmsEditRequestSchema = z
	.object({
		revision: z.number().int().nonnegative().openapi({ example: 2 }),
	})
	.openapi({ ref: "RollbackKmsEditRequest" });

export const rollbackKmsEditResponseSchema = z
	.object({
		resource: z.enum(["config", "key", "secret"]).openapi({ example: "key" }),
		id: z.string().openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
		revision: z.number().int().openapi({ example: 3 }),
		field_changes: z.array(kmsHistoryFieldChangeSchema),
		key: z.string().optional().openapi({ example: "aws-kms-prod" }),
		description: z.string().nullable().optional(),
		source: kmsSourceEnum.optional(),
		status: kmsStatusEnum.optional(),
		key_ref: z.string().nullable().optional(),
		region: z.string().nullable().optional(),
		credential_secret_id: z.string().nullable().optional(),
	})
	.openapi({ ref: "RollbackKmsEditResponse" });

const kmsHistoryConflictCurrentSchema = z
	.object({
		revision: z.number().int().openapi({ example: 2 }),
		id: z.string().optional(),
		org_id: z.string().optional(),
		key: z.string().optional(),
		description: z.string().nullable().optional(),
		source: kmsSourceEnum.optional(),
		status: kmsStatusEnum.optional(),
		key_ref: z.string().nullable().optional(),
		region: z.string().nullable().optional(),
		credential_secret_id: z.string().nullable().optional(),
	})
	.openapi({ ref: "KmsHistoryConflictCurrent" });

export const kmsHistoryConflictResponseSchema = z
	.union([
		z.object({
			error: z.string().openapi({ example: "KMS credential changed since it was loaded." }),
			code: z.literal("KMS_EDIT_CONFLICT").openapi({ example: "KMS_EDIT_CONFLICT" }),
			current: kmsHistoryConflictCurrentSchema,
		}),
		z.object({
			error: z.string().openapi({ example: "A KMS rewrap job is already in progress for this organization." }),
			code: z.literal("KMS_JOB_IN_PROGRESS").openapi({ example: "KMS_JOB_IN_PROGRESS" }),
		}),
		z.object({
			error: z.string().openapi({ example: "Another organization secret already uses this name." }),
			code: z.literal("ORG_SECRET_KEY_CONFLICT").openapi({ example: "ORG_SECRET_KEY_CONFLICT" }),
		}),
	])
	.openapi({ ref: "KmsHistoryConflictResponse" });
