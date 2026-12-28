/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type McpAgentAccessMutationResponse = {
    id: string;
    approval_status: McpAgentAccessMutationResponse.approval_status;
    kind: string;
};
export namespace McpAgentAccessMutationResponse {
    export enum approval_status {
        PENDING = 'pending',
        APPROVED = 'approved',
        REVOKED = 'revoked',
    }
}

