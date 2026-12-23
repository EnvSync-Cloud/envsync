/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { OrgSecretEditView } from './OrgSecretEditView';
import type { OrgSecretFieldChange } from './OrgSecretFieldChange';
export type PreviewOrgSecretResponse = {
    revision: number;
    before: OrgSecretEditView;
    after: OrgSecretEditView;
    diff: Array<OrgSecretFieldChange>;
    value_change: PreviewOrgSecretResponse.value_change;
    validation_code: string | null;
    validation_message: string | null;
};
export namespace PreviewOrgSecretResponse {
    export enum value_change {
        VALUE_UNCHANGED = 'value unchanged',
        VALUE_CHANGED = 'value changed',
    }
}

