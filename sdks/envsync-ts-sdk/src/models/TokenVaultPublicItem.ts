/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type TokenVaultPublicItem = {
    reference: string;
    name: string;
    kind: TokenVaultPublicItem.kind;
    status: TokenVaultPublicItem.status;
    stub: string;
};
export namespace TokenVaultPublicItem {
    export enum kind {
        STANDING = 'standing',
        SESSION = 'session',
        LLM_REQUEST = 'llm_request',
    }
    export enum status {
        ACTIVE = 'active',
        PENDING_COLLECTION = 'pending_collection',
    }
}

