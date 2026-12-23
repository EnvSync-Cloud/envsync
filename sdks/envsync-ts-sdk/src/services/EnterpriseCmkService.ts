/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CommitOrgKmsConfigRequest } from '../models/CommitOrgKmsConfigRequest';
import type { CommitOrgKmsCredentialRequest } from '../models/CommitOrgKmsCredentialRequest';
import type { CommitOrgKmsCredentialResponse } from '../models/CommitOrgKmsCredentialResponse';
import type { CreateOrgKmsCredentialRequest } from '../models/CreateOrgKmsCredentialRequest';
import type { ListKmsEditsQuery } from '../models/ListKmsEditsQuery';
import type { ListKmsEditsResponse } from '../models/ListKmsEditsResponse';
import type { OrgKmsAppsResponse } from '../models/OrgKmsAppsResponse';
import type { OrgKmsConfigResponse } from '../models/OrgKmsConfigResponse';
import type { OrgKmsCredentialResponse } from '../models/OrgKmsCredentialResponse';
import type { OrgKmsJobResponse } from '../models/OrgKmsJobResponse';
import type { OrgKmsVerifyResponse } from '../models/OrgKmsVerifyResponse';
import type { PreviewOrgKmsConfigResponse } from '../models/PreviewOrgKmsConfigResponse';
import type { PreviewOrgKmsCredentialRequest } from '../models/PreviewOrgKmsCredentialRequest';
import type { PreviewOrgKmsCredentialResponse } from '../models/PreviewOrgKmsCredentialResponse';
import type { RollbackKmsEditRequest } from '../models/RollbackKmsEditRequest';
import type { RollbackKmsEditResponse } from '../models/RollbackKmsEditResponse';
import type { UpdateOrgKmsConfigRequest } from '../models/UpdateOrgKmsConfigRequest';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class EnterpriseCmkService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Break-glass detach organization CMK
     * Hosted platform API. Enqueues detach-to-managed even if the org lost the kms grant or status is unavailable. Does not call ensureTenantKek.
     * @param xEnvSyncPlatformToken
     * @param orgId
     * @returns OrgKmsJobResponse Already on managed wrapping
     * @throws ApiError
     */
    public breakGlassDetachOrgKms(
        xEnvSyncPlatformToken: string,
        orgId: string,
    ): CancelablePromise<OrgKmsJobResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/kms/{orgId}/break-glass-detach',
            path: {
                'orgId': orgId,
            },
            headers: {
                'X-EnvSync-Platform-Token': xEnvSyncPlatformToken,
            },
            errors: {
                401: `Invalid platform token`,
                403: `Not hosted`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Get organization KMS config
     * Returns implicit managed/active when no org_kms_config row exists. Never returns key material.
     * @returns OrgKmsConfigResponse Organization KMS config
     * @throws ApiError
     */
    public getOrgKmsConfig(): CancelablePromise<OrgKmsConfigResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/kms',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Update organization KMS config
     * Self-host cloud sources return 403 CMK_HOSTED_ONLY. Hosted persists cloud source as pending until attach.
     * @param requestBody
     * @returns OrgKmsConfigResponse Organization KMS config updated
     * @throws ApiError
     */
    public updateOrgKmsConfig(
        requestBody?: UpdateOrgKmsConfigRequest,
    ): CancelablePromise<OrgKmsConfigResponse> {
        return this.httpRequest.request({
            method: 'PUT',
            url: '/api/v1/manage/kms',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                403: `Cloud CMK is Hosted-only`,
                409: `A rewrap job is already running`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Preview an organization KMS config edit
     * Returns the non-secret field diff and any validation code. Writes nothing. wrapped_kek is never returned.
     * @param requestBody
     * @returns PreviewOrgKmsConfigResponse Preview diff. validation_code is set when the edit would be rejected.
     * @throws ApiError
     */
    public previewOrgKmsConfig(
        requestBody?: UpdateOrgKmsConfigRequest,
    ): CancelablePromise<PreviewOrgKmsConfigResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/kms/config/preview',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                403: `Caller cannot manage org settings, or cloud CMK is Hosted-only`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Commit an organization KMS config edit
     * Requires the current revision. A mismatch is 409 KMS_EDIT_CONFLICT and leaves the row unchanged. Success increments revision and appends kms_edit_revision.
     * @param requestBody
     * @returns OrgKmsConfigResponse Organization KMS config updated
     * @throws ApiError
     */
    public commitOrgKmsConfig(
        requestBody?: CommitOrgKmsConfigRequest,
    ): CancelablePromise<OrgKmsConfigResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/kms/config/commit',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                403: `Caller cannot manage org settings, or cloud CMK is Hosted-only`,
                409: `Revision conflict. current is the non-secret view.`,
                422: `Detach or KEK rotation is required before this edit`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Create a purpose=kms org secret
     * Encrypts the value under scope __kms_config__ before insert. Does not require the integrations feature.
     * @param requestBody
     * @returns OrgKmsCredentialResponse Credential created (value redacted)
     * @throws ApiError
     */
    public createOrgKmsCredential(
        requestBody?: CreateOrgKmsCredentialRequest,
    ): CancelablePromise<OrgKmsCredentialResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/kms/credentials',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Preview a KMS credential edit
     * Returns the name and description diff. A new value is reported as the words value changed or value unchanged. Writes nothing. The plaintext and envelope are never returned.
     * @param id
     * @param requestBody
     * @returns PreviewOrgKmsCredentialResponse Preview diff. The stored credential is unchanged.
     * @throws ApiError
     */
    public previewOrgKmsCredential(
        id: string,
        requestBody?: PreviewOrgKmsCredentialRequest,
    ): CancelablePromise<PreviewOrgKmsCredentialResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/kms/credentials/{id}/preview',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Credential name is empty`,
                403: `Caller cannot manage org settings`,
                404: `Credential not found`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Commit a KMS credential edit
     * Requires the current revision. A mismatch is 409 KMS_EDIT_CONFLICT and leaves the row unchanged. Success increments revision. A new value is encrypted with the existing credential AAD and the previous envelope is stored in kms_edit_revision.sealed_envelope. The HTTP body never includes plaintext, the envelope, or sealed_envelope.
     * @param id
     * @param requestBody
     * @returns CommitOrgKmsCredentialResponse Credential updated. value_change is value changed or value unchanged.
     * @throws ApiError
     */
    public commitOrgKmsCredential(
        id: string,
        requestBody?: CommitOrgKmsCredentialRequest,
    ): CancelablePromise<CommitOrgKmsCredentialResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/kms/credentials/{id}/commit',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Credential name is empty`,
                403: `Caller cannot manage org settings`,
                404: `Credential not found`,
                409: `Revision conflict. current is the non-secret credential.`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * List KMS edit history
     * Returns at most 100 revisions, newest first: revision, actor, time, and field_changes for a config, key, or secret. The select list omits sealed_envelope and the stored wrapping snapshot. restores_value is true when a previous envelope is stored. The response never includes sealed_envelope, wrapped_kek, or secret bytes.
     * @param componentsSchemasListKmsEditsQuery
     * @returns ListKmsEditsResponse Edit history. An empty edits array means the resource has no stored revisions.
     * @throws ApiError
     */
    public listOrgKmsEdits(
        componentsSchemasListKmsEditsQuery?: ListKmsEditsQuery,
    ): CancelablePromise<ListKmsEditsResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/kms/edits',
            query: {
                '#/components/schemas/ListKmsEditsQuery': componentsSchemasListKmsEditsQuery,
            },
            errors: {
                400: `Unknown resource`,
                403: `Caller cannot manage org settings`,
                404: `Resource not found in this organization`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Roll back a KMS edit
     * Requires the current resource revision. A mismatch is 409 KMS_EDIT_CONFLICT and leaves the live row unchanged. A config rollback also refuses when the live source, status, wrapped KEK, or an active rewrap or attach job differs from the wrapping state stored with that revision. Wrapping drift is 409 KMS_EDIT_CONFLICT. An active job is 409 KMS_JOB_IN_PROGRESS. Neither writes. Success writes the stored non-secret fields back. Restoring managed clears wrapped_kek. A value change writes the stored sealed envelope back only when that envelope is sealed, then appends a revision whose field_changes include rollback: true. The response never includes sealed_envelope, wrapped_kek, or secret bytes.
     * @param id
     * @param requestBody
     * @returns RollbackKmsEditResponse Resource restored. field_changes include rollback: true and no secret bytes.
     * @throws ApiError
     */
    public rollbackOrgKmsEdit(
        id: string,
        requestBody?: RollbackKmsEditRequest,
    ): CancelablePromise<RollbackKmsEditResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/kms/edits/{id}/rollback',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                403: `Caller cannot manage org settings`,
                404: `Edit or resource not found`,
                409: `KMS_EDIT_CONFLICT: revision or wrapping drift. current is the non-secret view and the live row is unchanged. KMS_JOB_IN_PROGRESS: a rewrap or attach job is active. That response has no current and writes nothing.`,
                422: `Stored history cannot be restored`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Verify organization KMS
     * Managed source succeeds immediately. Cloud verify unwraps or first-wraps the tenant KEK.
     * @returns OrgKmsVerifyResponse Verify result
     * @throws ApiError
     */
    public verifyOrgKms(): CancelablePromise<OrgKmsVerifyResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/kms/verify',
            errors: {
                500: `Internal server error`,
                503: `CMK unavailable`,
            },
        });
    }
    /**
     * Rotate organization KEK
     * Re-wraps wrapped_kek under the current key_ref. Hosted cloud-only; does not rewrap DEKs.
     * @returns OrgKmsConfigResponse KEK rotated
     * @throws ApiError
     */
    public rotateOrgKmsKek(): CancelablePromise<OrgKmsConfigResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/kms/rotate-kek',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Attach organization CMK
     * Enqueues DEK rewrap under the tenant KEK with allow_root_unwrap during the attach window. Hosted only.
     * @returns OrgKmsJobResponse Attach job enqueued
     * @throws ApiError
     */
    public attachOrgKms(): CancelablePromise<OrgKmsJobResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/kms/attach',
            errors: {
                403: `Cloud CMK is Hosted-only`,
                409: `A rewrap job is already running`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Detach organization CMK to managed
     * Enqueues detach_managed. Does not call ensureTenantKek when status is unavailable.
     * @returns OrgKmsJobResponse Detach job enqueued
     * @throws ApiError
     */
    public detachOrgKms(): CancelablePromise<OrgKmsJobResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/kms/detach',
            errors: {
                409: `A rewrap job is already running`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Get organization KMS job
     * @param id
     * @returns OrgKmsJobResponse KMS job
     * @throws ApiError
     */
    public getOrgKmsJob(
        id: string,
    ): CancelablePromise<OrgKmsJobResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/kms/jobs/{id}',
            path: {
                'id': id,
            },
            errors: {
                404: `Job not found`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * List per-app KMS key info
     * Calls GetKeyInfo per app. Never returns key material.
     * @returns OrgKmsAppsResponse Per-app key metadata
     * @throws ApiError
     */
    public listOrgKmsApps(): CancelablePromise<OrgKmsAppsResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/kms/apps',
            errors: {
                500: `Internal server error`,
                503: `CMK unavailable`,
            },
        });
    }
}
