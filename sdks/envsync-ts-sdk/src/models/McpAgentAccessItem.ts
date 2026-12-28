/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type McpAgentAccessItem = {
    id: string;
    client_id: string;
    client_name: string;
    approval_status: McpAgentAccessItem.approval_status;
    kind: string;
    status: McpAgentAccessItem.status;
    source: McpAgentAccessItem.source;
    atrium_client_id: string | null;
    logo_uri: string | null;
    client_uri: string | null;
    is_cimd: boolean;
};
export namespace McpAgentAccessItem {
    export enum approval_status {
        PENDING = 'pending',
        APPROVED = 'approved',
        REVOKED = 'revoked',
    }
    export enum status {
        PENDING = 'pending',
        ACTIVE = 'active',
        REVOKED = 'revoked',
    }
    export enum source {
        ATRIUM_OAUTH = 'atrium_oauth',
        DCR = 'dcr',
    }
}

