/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type CreateVaultPolicyRequest = {
    subject: string;
    action: CreateVaultPolicyRequest.action;
    resource: string;
    effect?: CreateVaultPolicyRequest.effect;
};
export namespace CreateVaultPolicyRequest {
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

