/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type KmsHistoryConflictCurrent = {
    revision: number;
    id?: string;
    org_id?: string;
    key?: string;
    description?: string | null;
    source?: KmsHistoryConflictCurrent.source;
    status?: KmsHistoryConflictCurrent.status;
    key_ref?: string | null;
    region?: string | null;
    credential_secret_id?: string | null;
};
export namespace KmsHistoryConflictCurrent {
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

