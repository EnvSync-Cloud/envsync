/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type UpdateVaultPolicyRequest = {
    subject?: string;
    action?: UpdateVaultPolicyRequest.action;
    resource?: string;
    effect?: UpdateVaultPolicyRequest.effect;
};
export namespace UpdateVaultPolicyRequest {
    export enum action {
        ISSUE = 'issue',
        USE = 'use',
        REVOKE = 'revoke',
        ROTATE = 'rotate',
        INJECT = 'inject',
    }
    export enum effect {
        ALLOW = 'allow',
        DENY = 'deny',
    }
}

