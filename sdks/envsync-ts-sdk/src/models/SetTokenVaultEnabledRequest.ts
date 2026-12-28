/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type SetTokenVaultEnabledRequest = {
    enabled?: boolean;
    auto_approve_non_protected?: boolean;
    /**
     * Locked to true. Sending false is rejected with TOKEN_VAULT_PROTECTED_APPROVAL_LOCKED.
     */
    protected_requires_approval?: boolean;
};

