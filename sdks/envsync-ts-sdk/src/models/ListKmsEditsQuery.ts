/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type ListKmsEditsQuery = {
    resource: ListKmsEditsQuery.resource;
    id: string;
};
export namespace ListKmsEditsQuery {
    export enum resource {
        CONFIG = 'config',
        KEY = 'key',
        SECRET = 'secret',
        ORG_KMS_CONFIG = 'org_kms_config',
        KMS_CREDENTIAL = 'kms_credential',
        ORG_SECRET = 'org_secret',
    }
}

