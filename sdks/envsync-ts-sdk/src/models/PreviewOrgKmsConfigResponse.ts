/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { KmsConfigFieldChange } from './KmsConfigFieldChange';
import type { OrgKmsConfigResponse } from './OrgKmsConfigResponse';
export type PreviewOrgKmsConfigResponse = {
    revision: number;
    before: OrgKmsConfigResponse;
    after: OrgKmsConfigResponse;
    diff: Array<KmsConfigFieldChange>;
    validation_code: string | null;
    validation_message: string | null;
};

