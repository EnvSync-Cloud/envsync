import { enterpriseRouter } from "./router";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";

import { KmsController } from "../controllers/kms.controller";
import { authMiddleware } from "envsync-api/ports/middlewares";
import { enterpriseGuard } from "envsync-api/ports/middlewares";
import { orgFeatureGuard } from "envsync-api/ports/middlewares";
import { platformAdminMiddleware } from "envsync-api/ports/middlewares";
import { requirePermission } from "envsync-api/ports/middlewares";
import { errorResponseSchema } from "envsync-api/ports/validators-common";
import {
	commitOrgKmsConfigRequestSchema,
	commitOrgKmsCredentialRequestSchema,
	commitOrgKmsCredentialResponseSchema,
	createOrgKmsCredentialRequestSchema,
	kmsCredentialEditConflictResponseSchema,
	kmsEditConflictResponseSchema,
	kmsHistoryConflictResponseSchema,
	listKmsEditsQuerySchema,
	listKmsEditsResponseSchema,
	orgKmsAppsResponseSchema,
	orgKmsBreakGlassParamSchema,
	orgKmsConfigResponseSchema,
	orgKmsCredentialParamSchema,
	orgKmsCredentialResponseSchema,
	orgKmsJobParamSchema,
	orgKmsJobResponseSchema,
	orgKmsVerifyResponseSchema,
	previewOrgKmsConfigResponseSchema,
	previewOrgKmsCredentialRequestSchema,
	previewOrgKmsCredentialResponseSchema,
	rollbackKmsEditParamSchema,
	rollbackKmsEditRequestSchema,
	rollbackKmsEditResponseSchema,
	updateOrgKmsConfigRequestSchema,
} from "../validators/kms.validator";
import { registerCmkTenantWrappingProvider } from "../services/cmk.service";

registerCmkTenantWrappingProvider();

const app = enterpriseRouter();

const platformTokenParam = {
	name: "X-EnvSync-Platform-Token",
	in: "header" as const,
	required: true,
	schema: { type: "string" as const },
};

app.post(
	"/:orgId/break-glass-detach",
	describeRoute({
		operationId: "breakGlassDetachOrgKms",
		summary: "Break-glass detach organization CMK",
		description:
			"Hosted platform API. Enqueues detach-to-managed even if the org lost the kms grant or status is unavailable. Does not call ensureTenantKek.",
		tags: ["Enterprise CMK"],
		parameters: [platformTokenParam],
		responses: {
			200: {
				description: "Already on managed wrapping",
				content: { "application/json": { schema: resolver(orgKmsJobResponseSchema) } },
			},
			202: {
				description: "Detach job enqueued",
				content: { "application/json": { schema: resolver(orgKmsJobResponseSchema) } },
			},
			401: {
				description: "Invalid platform token",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			403: {
				description: "Not hosted",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	platformAdminMiddleware(),
	zValidator("param", orgKmsBreakGlassParamSchema),
	KmsController.breakGlassDetach,
);

const manage = enterpriseRouter();
manage.use(authMiddleware());
manage.use(enterpriseGuard("kms"));
manage.use(requirePermission("can_manage_org_settings", "org"));
manage.use(orgFeatureGuard("kms"));

manage.get(
	"/",
	describeRoute({
		operationId: "getOrgKmsConfig",
		summary: "Get organization KMS config",
		description: "Returns implicit managed/active when no org_kms_config row exists. Never returns key material.",
		tags: ["Enterprise CMK"],
		responses: {
			200: {
				description: "Organization KMS config",
				content: { "application/json": { schema: resolver(orgKmsConfigResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	KmsController.getConfig,
);

manage.put(
	"/",
	describeRoute({
		operationId: "updateOrgKmsConfig",
		summary: "Update organization KMS config",
		description: "Self-host cloud sources return 403 CMK_HOSTED_ONLY. Hosted persists cloud source as pending until attach.",
		tags: ["Enterprise CMK"],
		responses: {
			200: {
				description: "Organization KMS config updated",
				content: { "application/json": { schema: resolver(orgKmsConfigResponseSchema) } },
			},
			403: {
				description: "Cloud CMK is Hosted-only",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			409: {
				description: "A rewrap job is already running",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("json", updateOrgKmsConfigRequestSchema),
	KmsController.updateConfig,
);

manage.post(
	"/config/preview",
	describeRoute({
		operationId: "previewOrgKmsConfig",
		summary: "Preview an organization KMS config edit",
		description:
			"Returns the non-secret field diff and any validation code. Writes nothing. wrapped_kek is never returned.",
		tags: ["Enterprise CMK"],
		responses: {
			200: {
				description: "Preview diff. validation_code is set when the edit would be rejected.",
				content: { "application/json": { schema: resolver(previewOrgKmsConfigResponseSchema) } },
			},
			403: {
				description: "Caller cannot manage org settings, or cloud CMK is Hosted-only",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("json", updateOrgKmsConfigRequestSchema),
	KmsController.previewConfig,
);

manage.post(
	"/config/commit",
	describeRoute({
		operationId: "commitOrgKmsConfig",
		summary: "Commit an organization KMS config edit",
		description:
			"Requires the current revision. A mismatch is 409 KMS_EDIT_CONFLICT and leaves the row unchanged. Success increments revision and appends kms_edit_revision.",
		tags: ["Enterprise CMK"],
		responses: {
			200: {
				description: "Organization KMS config updated",
				content: { "application/json": { schema: resolver(orgKmsConfigResponseSchema) } },
			},
			403: {
				description: "Caller cannot manage org settings, or cloud CMK is Hosted-only",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			409: {
				description: "Revision conflict. current is the non-secret view.",
				content: { "application/json": { schema: resolver(kmsEditConflictResponseSchema) } },
			},
			422: {
				description: "Detach or KEK rotation is required before this edit",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("json", commitOrgKmsConfigRequestSchema),
	KmsController.commitConfig,
);

manage.post(
	"/credentials",
	describeRoute({
		operationId: "createOrgKmsCredential",
		summary: "Create a purpose=kms org secret",
		description: "Encrypts the value under scope __kms_config__ before insert. Does not require the integrations feature.",
		tags: ["Enterprise CMK"],
		responses: {
			201: {
				description: "Credential created (value redacted)",
				content: { "application/json": { schema: resolver(orgKmsCredentialResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("json", createOrgKmsCredentialRequestSchema),
	KmsController.createCredential,
);

manage.post(
	"/credentials/:id/preview",
	describeRoute({
		operationId: "previewOrgKmsCredential",
		summary: "Preview a KMS credential edit",
		description:
			"Returns the name and description diff. A new value is reported as the words value changed or value unchanged. Writes nothing. The plaintext and envelope are never returned.",
		tags: ["Enterprise CMK"],
		responses: {
			200: {
				description: "Preview diff. The stored credential is unchanged.",
				content: { "application/json": { schema: resolver(previewOrgKmsCredentialResponseSchema) } },
			},
			400: {
				description: "Credential name is empty",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			403: {
				description: "Caller cannot manage org settings",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			404: {
				description: "Credential not found",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("param", orgKmsCredentialParamSchema),
	zValidator("json", previewOrgKmsCredentialRequestSchema),
	KmsController.previewCredential,
);

manage.post(
	"/credentials/:id/commit",
	describeRoute({
		operationId: "commitOrgKmsCredential",
		summary: "Commit a KMS credential edit",
		description:
			"Requires the current revision. A mismatch is 409 KMS_EDIT_CONFLICT and leaves the row unchanged. Success increments revision. A new value is encrypted with the existing credential AAD and the previous envelope is stored in kms_edit_revision.sealed_envelope. The HTTP body never includes plaintext, the envelope, or sealed_envelope.",
		tags: ["Enterprise CMK"],
		responses: {
			200: {
				description: "Credential updated. value_change is value changed or value unchanged.",
				content: { "application/json": { schema: resolver(commitOrgKmsCredentialResponseSchema) } },
			},
			400: {
				description: "Credential name is empty",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			403: {
				description: "Caller cannot manage org settings",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			404: {
				description: "Credential not found",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			409: {
				description: "Revision conflict. current is the non-secret credential.",
				content: { "application/json": { schema: resolver(kmsCredentialEditConflictResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("param", orgKmsCredentialParamSchema),
	zValidator("json", commitOrgKmsCredentialRequestSchema),
	KmsController.commitCredential,
);

manage.get(
	"/edits",
	describeRoute({
		operationId: "listOrgKmsEdits",
		summary: "List KMS edit history",
		description:
			"Returns at most 100 revisions, newest first: revision, actor, time, and field_changes for a config, key, or secret. The select list omits sealed_envelope and the stored wrapping snapshot. restores_value is true when a previous envelope is stored. The response never includes sealed_envelope, wrapped_kek, or secret bytes.",
		tags: ["Enterprise CMK"],
		responses: {
			200: {
				description: "Edit history. An empty edits array means the resource has no stored revisions.",
				content: { "application/json": { schema: resolver(listKmsEditsResponseSchema) } },
			},
			400: {
				description: "Unknown resource",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			403: {
				description: "Caller cannot manage org settings",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			404: {
				description: "Resource not found in this organization",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("query", listKmsEditsQuerySchema),
	KmsController.listEdits,
);

manage.post(
	"/edits/:id/rollback",
	describeRoute({
		operationId: "rollbackOrgKmsEdit",
		summary: "Roll back a KMS edit",
		description:
			"Requires the current resource revision. A mismatch is 409 KMS_EDIT_CONFLICT and leaves the live row unchanged. A config rollback also refuses when the live source, status, wrapped KEK, or an active rewrap or attach job differs from the wrapping state stored with that revision. Wrapping drift is 409 KMS_EDIT_CONFLICT. An active job is 409 KMS_JOB_IN_PROGRESS. Neither writes. Success writes the stored non-secret fields back. Restoring managed clears wrapped_kek. A value change writes the stored sealed envelope back only when that envelope is sealed, then appends a revision whose field_changes include rollback: true. The response never includes sealed_envelope, wrapped_kek, or secret bytes.",
		tags: ["Enterprise CMK"],
		responses: {
			200: {
				description: "Resource restored. field_changes include rollback: true and no secret bytes.",
				content: { "application/json": { schema: resolver(rollbackKmsEditResponseSchema) } },
			},
			403: {
				description: "Caller cannot manage org settings",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			404: {
				description: "Edit or resource not found",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			409: {
				description:
					"KMS_EDIT_CONFLICT: revision or wrapping drift. current is the non-secret view and the live row is unchanged. KMS_JOB_IN_PROGRESS: a rewrap or attach job is active. That response has no current and writes nothing.",
				content: { "application/json": { schema: resolver(kmsHistoryConflictResponseSchema) } },
			},
			422: {
				description: "Stored history cannot be restored",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("param", rollbackKmsEditParamSchema),
	zValidator("json", rollbackKmsEditRequestSchema),
	KmsController.rollbackEdit,
);

manage.post(
	"/verify",
	describeRoute({
		operationId: "verifyOrgKms",
		summary: "Verify organization KMS",
		description: "Managed source succeeds immediately. Cloud verify unwraps or first-wraps the tenant KEK.",
		tags: ["Enterprise CMK"],
		responses: {
			200: {
				description: "Verify result",
				content: { "application/json": { schema: resolver(orgKmsVerifyResponseSchema) } },
			},
			503: {
				description: "CMK unavailable",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	KmsController.verify,
);

manage.post(
	"/rotate-kek",
	describeRoute({
		operationId: "rotateOrgKmsKek",
		summary: "Rotate organization KEK",
		description: "Re-wraps wrapped_kek under the current key_ref. Hosted cloud-only; does not rewrap DEKs.",
		tags: ["Enterprise CMK"],
		responses: {
			200: {
				description: "KEK rotated",
				content: { "application/json": { schema: resolver(orgKmsConfigResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	KmsController.rotateKek,
);

manage.post(
	"/attach",
	describeRoute({
		operationId: "attachOrgKms",
		summary: "Attach organization CMK",
		description:
			"Enqueues DEK rewrap under the tenant KEK with allow_root_unwrap during the attach window. Hosted only.",
		tags: ["Enterprise CMK"],
		responses: {
			202: {
				description: "Attach job enqueued",
				content: { "application/json": { schema: resolver(orgKmsJobResponseSchema) } },
			},
			403: {
				description: "Cloud CMK is Hosted-only",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			409: {
				description: "A rewrap job is already running",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	KmsController.attach,
);

manage.post(
	"/detach",
	describeRoute({
		operationId: "detachOrgKms",
		summary: "Detach organization CMK to managed",
		description: "Enqueues detach_managed. Does not call ensureTenantKek when status is unavailable.",
		tags: ["Enterprise CMK"],
		responses: {
			202: {
				description: "Detach job enqueued",
				content: { "application/json": { schema: resolver(orgKmsJobResponseSchema) } },
			},
			409: {
				description: "A rewrap job is already running",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	KmsController.detach,
);

manage.get(
	"/jobs/:id",
	describeRoute({
		operationId: "getOrgKmsJob",
		summary: "Get organization KMS job",
		tags: ["Enterprise CMK"],
		responses: {
			200: {
				description: "KMS job",
				content: { "application/json": { schema: resolver(orgKmsJobResponseSchema) } },
			},
			404: {
				description: "Job not found",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("param", orgKmsJobParamSchema),
	KmsController.getJob,
);

manage.get(
	"/apps",
	describeRoute({
		operationId: "listOrgKmsApps",
		summary: "List per-app KMS key info",
		description: "Calls GetKeyInfo per app. Never returns key material.",
		tags: ["Enterprise CMK"],
		responses: {
			200: {
				description: "Per-app key metadata",
				content: { "application/json": { schema: resolver(orgKmsAppsResponseSchema) } },
			},
			503: {
				description: "CMK unavailable",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			500: {
				description: "Internal server error",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	KmsController.listApps,
);

app.route("/", manage);

export default app;
