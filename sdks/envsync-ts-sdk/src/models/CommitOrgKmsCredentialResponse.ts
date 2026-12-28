/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { OrgKmsCredentialResponse } from './OrgKmsCredentialResponse';
export type CommitOrgKmsCredentialResponse = (OrgKmsCredentialResponse & {
    value_change: CommitOrgKmsCredentialResponse.value_change;
});
export namespace CommitOrgKmsCredentialResponse {
    export enum value_change {
        VALUE_UNCHANGED = 'value unchanged',
        VALUE_CHANGED = 'value changed',
    }
}

