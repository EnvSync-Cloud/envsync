/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type VaultPolicyResponse = {
    id: string;
    org_id: string;
    subject: string;
    action: VaultPolicyResponse.action;
    resource: string;
    effect: VaultPolicyResponse.effect;
    created_at: string;
};
export namespace VaultPolicyResponse {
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

