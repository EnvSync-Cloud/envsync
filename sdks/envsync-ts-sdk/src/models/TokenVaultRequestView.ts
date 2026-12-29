/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type TokenVaultRequestView = {
    reference: string;
    name: string;
    secret_name: string;
    agent_label: string;
    app_id: string | null;
    app_name: string;
    env_type_id: string | null;
    environment_type: string;
    protected: boolean | null;
    session_id: string;
    status: TokenVaultRequestView.status;
    kind: TokenVaultRequestView.kind;
    stub: string;
};
export namespace TokenVaultRequestView {
    export enum status {
        ACTIVE = 'active',
        PENDING_COLLECTION = 'pending_collection',
    }
    export enum kind {
        STANDING = 'standing',
        SESSION = 'session',
        LLM_REQUEST = 'llm_request',
    }
}

