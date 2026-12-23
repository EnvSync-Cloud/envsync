/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { OrgSecretEditView } from './OrgSecretEditView';
export type CommitOrgSecretResponse = (OrgSecretEditView & {
    value_change: CommitOrgSecretResponse.value_change;
});
export namespace CommitOrgSecretResponse {
    export enum value_change {
        VALUE_UNCHANGED = 'value unchanged',
        VALUE_CHANGED = 'value changed',
    }
}

