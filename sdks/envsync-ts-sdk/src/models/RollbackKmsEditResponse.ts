/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { KmsHistoryFieldChange } from './KmsHistoryFieldChange';
export type RollbackKmsEditResponse = {
    resource: RollbackKmsEditResponse.resource;
    id: string;
    revision: number;
    field_changes: Array<KmsHistoryFieldChange>;
    key?: string;
    description?: string | null;
    source?: RollbackKmsEditResponse.source;
    status?: RollbackKmsEditResponse.status;
    key_ref?: string | null;
    region?: string | null;
    credential_secret_id?: string | null;
};
export namespace RollbackKmsEditResponse {
    export enum resource {
        CONFIG = 'config',
        KEY = 'key',
        SECRET = 'secret',
    }
    export enum source {
        MANAGED = 'managed',
        AWS_KMS = 'aws-kms',
        GCP_KMS = 'gcp-kms',
        AZURE_KV = 'azure-kv',
    }
    export enum status {
        ACTIVE = 'active',
        PENDING = 'pending',
        ROTATING = 'rotating',
        UNAVAILABLE = 'unavailable',
        DISABLED = 'disabled',
    }
}

