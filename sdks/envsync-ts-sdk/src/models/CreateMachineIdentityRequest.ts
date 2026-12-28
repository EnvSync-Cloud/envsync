/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type CreateMachineIdentityRequest = {
    name: string;
    kind: CreateMachineIdentityRequest.kind;
    /**
     * Device public key (SPKI base64 or PEM). Private keys are rejected.
     */
    device_key: string;
    /**
     * Default 900s. Values above 3600 are clamped to 3600.
     */
    lifetime_seconds?: number;
};
export namespace CreateMachineIdentityRequest {
    export enum kind {
        AGENT = 'agent',
        CI = 'ci',
    }
}

