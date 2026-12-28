/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type FirstVisitStatusResponse = {
    first_visit: boolean;
    deployment_mode: FirstVisitStatusResponse.deployment_mode;
    edition: FirstVisitStatusResponse.edition;
    setup_token_required: boolean;
};
export namespace FirstVisitStatusResponse {
    export enum deployment_mode {
        HOSTED = 'hosted',
        SELFHOSTED = 'selfhosted',
    }
    export enum edition {
        OSS = 'oss',
        ENTERPRISE = 'enterprise',
    }
}

