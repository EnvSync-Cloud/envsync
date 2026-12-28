/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type KmsConfigFieldChange = {
    field: KmsConfigFieldChange.field;
    before: string | null;
    after: string | null;
};
export namespace KmsConfigFieldChange {
    export enum field {
        SOURCE = 'source',
        STATUS = 'status',
        KEY_REF = 'key_ref',
        REGION = 'region',
        CREDENTIAL_SECRET_ID = 'credential_secret_id',
    }
}

