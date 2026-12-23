/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CommitOrgSecretRequest } from '../models/CommitOrgSecretRequest';
import type { CommitOrgSecretResponse } from '../models/CommitOrgSecretResponse';
import type { CreateEnvTypeMappingRequest } from '../models/CreateEnvTypeMappingRequest';
import type { CreateIntegrationBindingRequest } from '../models/CreateIntegrationBindingRequest';
import type { CreateManualSyncRunRequest } from '../models/CreateManualSyncRunRequest';
import type { CreateOrgSecretRequest } from '../models/CreateOrgSecretRequest';
import type { CreateProviderConnectionRequest } from '../models/CreateProviderConnectionRequest';
import type { EnterpriseProvidersResponse } from '../models/EnterpriseProvidersResponse';
import type { EnvTypeMapping } from '../models/EnvTypeMapping';
import type { EnvTypeMappingsResponse } from '../models/EnvTypeMappingsResponse';
import type { IntegrationBinding } from '../models/IntegrationBinding';
import type { IntegrationBindingsResponse } from '../models/IntegrationBindingsResponse';
import type { ListKmsEditsResponse } from '../models/ListKmsEditsResponse';
import type { OrgSecret } from '../models/OrgSecret';
import type { OrgSecretModelResponse } from '../models/OrgSecretModelResponse';
import type { OrgSecretsResponse } from '../models/OrgSecretsResponse';
import type { PreviewOrgSecretRequest } from '../models/PreviewOrgSecretRequest';
import type { PreviewOrgSecretResponse } from '../models/PreviewOrgSecretResponse';
import type { ProviderConnection } from '../models/ProviderConnection';
import type { ProviderConnectionsResponse } from '../models/ProviderConnectionsResponse';
import type { RollbackKmsEditRequest } from '../models/RollbackKmsEditRequest';
import type { RollbackKmsEditResponse } from '../models/RollbackKmsEditResponse';
import type { SyncAuditEventsResponse } from '../models/SyncAuditEventsResponse';
import type { SyncRun } from '../models/SyncRun';
import type { SyncRunsResponse } from '../models/SyncRunsResponse';
import type { UpdateEnvTypeMappingRequest } from '../models/UpdateEnvTypeMappingRequest';
import type { UpdateIntegrationBindingRequest } from '../models/UpdateIntegrationBindingRequest';
import type { UpdateOrgSecretRequest } from '../models/UpdateOrgSecretRequest';
import type { UpdateProviderConnectionRequest } from '../models/UpdateProviderConnectionRequest';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class EnterpriseService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * List Enterprise Providers
     * @returns EnterpriseProvidersResponse Enterprise provider catalog
     * @throws ApiError
     */
    public listEnterpriseProviders(): CancelablePromise<EnterpriseProvidersResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/enterprise/providers',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Get Enterprise Org Secret Model
     * @returns OrgSecretModelResponse Org secret model
     * @throws ApiError
     */
    public getEnterpriseOrgSecretModel(): CancelablePromise<OrgSecretModelResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/enterprise/org-secrets/model',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * List Enterprise Provider Connections
     * @returns ProviderConnectionsResponse Provider connections
     * @throws ApiError
     */
    public listEnterpriseProviderConnections(): CancelablePromise<ProviderConnectionsResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/enterprise/provider-connections',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Create Enterprise Provider Connection
     * @param requestBody
     * @returns ProviderConnection Provider connection created
     * @throws ApiError
     */
    public createEnterpriseProviderConnection(
        requestBody?: CreateProviderConnectionRequest,
    ): CancelablePromise<ProviderConnection> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/enterprise/provider-connections',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Update Enterprise Provider Connection
     * @param id
     * @param requestBody
     * @returns ProviderConnection Provider connection updated
     * @throws ApiError
     */
    public updateEnterpriseProviderConnection(
        id: string,
        requestBody?: UpdateProviderConnectionRequest,
    ): CancelablePromise<ProviderConnection> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/v1/manage/enterprise/provider-connections/{id}',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * List Enterprise Org Secrets
     * @returns OrgSecretsResponse Org secrets
     * @throws ApiError
     */
    public listEnterpriseOrgSecrets(): CancelablePromise<OrgSecretsResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/enterprise/org-secrets',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Create Enterprise Org Secret
     * @param requestBody
     * @returns OrgSecret Org secret created
     * @throws ApiError
     */
    public createEnterpriseOrgSecret(
        requestBody?: CreateOrgSecretRequest,
    ): CancelablePromise<OrgSecret> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/enterprise/org-secrets',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Update Enterprise Org Secret
     * Success increments revision and appends kms_edit_revision, same as commit. A new value is sealed, and the previous value is sealed before it is stored in sealed_envelope. A legacy plaintext row is sealed even when the value is omitted. The HTTP body never includes the value or sealed_envelope. A purpose=kms row is rejected. A later commit that still holds the previous revision is 409 KMS_EDIT_CONFLICT.
     * @param id
     * @param requestBody
     * @returns OrgSecret Org secret updated
     * @throws ApiError
     */
    public updateEnterpriseOrgSecret(
        id: string,
        requestBody?: UpdateOrgSecretRequest,
    ): CancelablePromise<OrgSecret> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/v1/manage/enterprise/org-secrets/{id}',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Preview an organization secret edit
     * Returns the name and description diff. A new value is reported as the words value changed or value unchanged. Whitespace-only values are value unchanged. A rename onto another non-kms secret name in the same org sets validation_code ORG_SECRET_KEY_CONFLICT and writes nothing. The plaintext and sealed envelope are never returned. A purpose=kms row is not found on this route.
     * @param id
     * @param requestBody
     * @returns PreviewOrgSecretResponse Preview diff. The stored secret is unchanged.
     * @throws ApiError
     */
    public previewEnterpriseOrgSecret(
        id: string,
        requestBody?: PreviewOrgSecretRequest,
    ): CancelablePromise<PreviewOrgSecretResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/enterprise/org-secrets/{id}/preview',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Secret name is empty`,
                404: `Org secret not found`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Commit an organization secret edit
     * Requires the current revision. A mismatch is 409 KMS_EDIT_CONFLICT and leaves the row unchanged. A rename onto another non-kms secret name in the same org is 409 ORG_SECRET_KEY_CONFLICT and leaves the row unchanged. Success increments revision. A new value is sealed, and the previous value is sealed before it is stored in kms_edit_revision.sealed_envelope. A name-only edit seals a legacy plaintext live value and stores no envelope. Whitespace-only values do not rotate the secret. The HTTP body never includes the value or sealed_envelope. A purpose=kms row is not found on this route.
     * @param id
     * @param requestBody
     * @returns CommitOrgSecretResponse Secret updated. value_change is value changed or value unchanged.
     * @throws ApiError
     */
    public commitEnterpriseOrgSecret(
        id: string,
        requestBody?: CommitOrgSecretRequest,
    ): CancelablePromise<CommitOrgSecretResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/enterprise/org-secrets/{id}/commit',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Secret name is empty`,
                404: `Org secret not found`,
                409: `KMS_EDIT_CONFLICT returns current, the non-secret view. ORG_SECRET_KEY_CONFLICT means the new name is already used by another non-kms secret in this org. Neither response includes the value or sealed_envelope, and neither writes.`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * List organization secret edit history
     * Returns at most 100 revisions, newest first, for one non-kms org secret. Requires can_manage_org_settings and stays inside the caller's organization. The select list omits sealed_envelope. restores_value is true when a previous envelope is stored. The response never includes sealed_envelope or secret bytes. Config and credential history stay on the KMS routes.
     * @param id
     * @returns ListKmsEditsResponse Edit history. An empty edits array means the secret has no stored revisions.
     * @throws ApiError
     */
    public listEnterpriseOrgSecretEdits(
        id: string,
    ): CancelablePromise<ListKmsEditsResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/enterprise/org-secrets/{id}/edits',
            path: {
                'id': id,
            },
            errors: {
                403: `Caller cannot manage org settings, or integrations are not entitled`,
                404: `Org secret not found in this organization`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Roll back an organization secret edit
     * Requires the current secret revision and can_manage_org_settings. The secret must belong to the caller's organization. A mismatch is 409 KMS_EDIT_CONFLICT and leaves the row unchanged. A config or credential edit id is not found on this route. Success writes the stored name and description back. A value change writes the stored sealed envelope back only when that envelope is sealed, then appends a revision whose field_changes include rollback: true. The response never includes sealed_envelope or secret bytes.
     * @param id
     * @param editId
     * @param requestBody
     * @returns RollbackKmsEditResponse Secret restored. field_changes include rollback: true and no secret bytes.
     * @throws ApiError
     */
    public rollbackEnterpriseOrgSecretEdit(
        id: string,
        editId: string,
        requestBody?: RollbackKmsEditRequest,
    ): CancelablePromise<RollbackKmsEditResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/enterprise/org-secrets/{id}/edits/{editId}/rollback',
            path: {
                'id': id,
                'editId': editId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                403: `Caller cannot manage org settings, or integrations are not entitled`,
                404: `Edit or org secret not found in this organization`,
                409: `KMS_EDIT_CONFLICT: revision drift. current is the non-secret view and the live row is unchanged. ORG_SECRET_KEY_CONFLICT: the restored name is already used by another non-kms secret. That response has no current and writes nothing.`,
                422: `Stored history cannot be restored`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * List Enterprise Integration Bindings
     * @param appId
     * @returns IntegrationBindingsResponse Integration bindings
     * @throws ApiError
     */
    public listEnterpriseIntegrationBindings(
        appId: string,
    ): CancelablePromise<IntegrationBindingsResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/enterprise/apps/{app_id}/bindings',
            path: {
                'app_id': appId,
            },
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Create Enterprise Integration Binding
     * @param appId
     * @param requestBody
     * @returns IntegrationBinding Integration binding created
     * @throws ApiError
     */
    public createEnterpriseIntegrationBinding(
        appId: string,
        requestBody?: CreateIntegrationBindingRequest,
    ): CancelablePromise<IntegrationBinding> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/enterprise/apps/{app_id}/bindings',
            path: {
                'app_id': appId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Update Enterprise Integration Binding
     * @param appId
     * @param id
     * @param requestBody
     * @returns IntegrationBinding Integration binding updated
     * @throws ApiError
     */
    public updateEnterpriseIntegrationBinding(
        appId: string,
        id: string,
        requestBody?: UpdateIntegrationBindingRequest,
    ): CancelablePromise<IntegrationBinding> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/v1/manage/enterprise/apps/{app_id}/bindings/{id}',
            path: {
                'app_id': appId,
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * List Enterprise Env-Type Mappings
     * @param appId
     * @returns EnvTypeMappingsResponse Env-type mappings
     * @throws ApiError
     */
    public listEnterpriseEnvTypeMappings(
        appId: string,
    ): CancelablePromise<EnvTypeMappingsResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/enterprise/apps/{app_id}/env-type-mappings',
            path: {
                'app_id': appId,
            },
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Create Enterprise Env-Type Mapping
     * @param appId
     * @param requestBody
     * @returns EnvTypeMapping Env-type mapping created
     * @throws ApiError
     */
    public createEnterpriseEnvTypeMapping(
        appId: string,
        requestBody?: CreateEnvTypeMappingRequest,
    ): CancelablePromise<EnvTypeMapping> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/enterprise/apps/{app_id}/env-type-mappings',
            path: {
                'app_id': appId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Update Enterprise Env-Type Mapping
     * @param appId
     * @param id
     * @param requestBody
     * @returns EnvTypeMapping Env-type mapping updated
     * @throws ApiError
     */
    public updateEnterpriseEnvTypeMapping(
        appId: string,
        id: string,
        requestBody?: UpdateEnvTypeMappingRequest,
    ): CancelablePromise<EnvTypeMapping> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/v1/manage/enterprise/apps/{app_id}/env-type-mappings/{id}',
            path: {
                'app_id': appId,
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * List Enterprise Sync Runs
     * @returns SyncRunsResponse Sync runs
     * @throws ApiError
     */
    public listEnterpriseSyncRuns(): CancelablePromise<SyncRunsResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/enterprise/sync-runs',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Create Enterprise Manual Sync Run
     * @param requestBody
     * @returns SyncRun Sync run created
     * @throws ApiError
     */
    public createEnterpriseManualSyncRun(
        requestBody?: CreateManualSyncRunRequest,
    ): CancelablePromise<SyncRun> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/enterprise/sync-runs/manual',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * List Enterprise Sync Audit Events
     * @param syncRunId
     * @returns SyncAuditEventsResponse Sync audit events
     * @throws ApiError
     */
    public listEnterpriseSyncAuditEvents(
        syncRunId: string,
    ): CancelablePromise<SyncAuditEventsResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/enterprise/sync-runs/{sync_run_id}/events',
            path: {
                'sync_run_id': syncRunId,
            },
            errors: {
                500: `Internal server error`,
            },
        });
    }
}
