/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { KmsCredentialFieldChange } from './KmsCredentialFieldChange';
import type { OrgKmsCredentialResponse } from './OrgKmsCredentialResponse';
export type PreviewOrgKmsCredentialResponse = {
    revision: number;
    before: OrgKmsCredentialResponse;
    after: OrgKmsCredentialResponse;
    diff: Array<KmsCredentialFieldChange>;
    value_change: PreviewOrgKmsCredentialResponse.value_change;
    validation_code: string | null;
    validation_message: string | null;
};
export namespace PreviewOrgKmsCredentialResponse {
    export enum value_change {
        VALUE_UNCHANGED = 'value unchanged',
        VALUE_CHANGED = 'value changed',
    }
}

