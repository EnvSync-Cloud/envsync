/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type ApiKeyResponse = {
    id: string;
    user_id: string;
    org_id: string;
    description: string;
    is_active: boolean;
    /**
     * Non-secret prefix used to recognize the key. Not the secret and not the hash.
     */
    key_hint: string | null;
    created_at: string;
    updated_at: string;
    last_used_at: string | null;
};

