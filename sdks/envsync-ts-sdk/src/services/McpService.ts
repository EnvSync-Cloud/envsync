/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApproveMcpChangeResponse } from '../models/ApproveMcpChangeResponse';
import type { ListMcpAgentAccessResponse } from '../models/ListMcpAgentAccessResponse';
import type { ListMcpChangeRequestsResponse } from '../models/ListMcpChangeRequestsResponse';
import type { McpAgentAccessMutationResponse } from '../models/McpAgentAccessMutationResponse';
import type { McpAgentDcrResponse } from '../models/McpAgentDcrResponse';
import type { UpdateMcpAgentDcrRequest } from '../models/UpdateMcpAgentDcrRequest';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class McpService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * List MCP agent access
     * List pending, approved, and revoked MCP agent clients for the organization.
     * @returns ListMcpAgentAccessResponse Agent access queue
     * @throws ApiError
     */
    public listMcpAgentAccess(): CancelablePromise<ListMcpAgentAccessResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/mcp/agent-access',
            errors: {
                401: `Authentication failed`,
            },
        });
    }
    /**
     * Approve MCP agent access
     * Approve a pending MCP agent client. No request body.
     * @param id
     * @returns McpAgentAccessMutationResponse Agent approved
     * @throws ApiError
     */
    public approveMcpAgentAccess(
        id: string,
    ): CancelablePromise<McpAgentAccessMutationResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/mcp/agent-access/{id}/approve',
            path: {
                'id': id,
            },
            errors: {
                401: `Authentication failed`,
                403: `Not allowed`,
            },
        });
    }
    /**
     * Revoke MCP agent access
     * Revoke an MCP agent client. No request body.
     * @param id
     * @returns McpAgentAccessMutationResponse Agent revoked
     * @throws ApiError
     */
    public revokeMcpAgentAccess(
        id: string,
    ): CancelablePromise<McpAgentAccessMutationResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/mcp/agent-access/{id}/revoke',
            path: {
                'id': id,
            },
            errors: {
                401: `Authentication failed`,
                403: `Not allowed`,
            },
        });
    }
    /**
     * Get MCP agent DCR registration
     * Read whether dynamic client registration is enabled for this organization.
     * @returns McpAgentDcrResponse DCR registration flag
     * @throws ApiError
     */
    public getMcpAgentDcr(): CancelablePromise<McpAgentDcrResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/mcp/agent-dcr',
            errors: {
                401: `Authentication failed`,
            },
        });
    }
    /**
     * Update MCP agent DCR registration
     * Enable or disable dynamic client registration. Accepts enabled or agent_dcr_registration.
     * @param requestBody
     * @returns McpAgentDcrResponse DCR registration flag
     * @throws ApiError
     */
    public updateMcpAgentDcr(
        requestBody?: UpdateMcpAgentDcrRequest,
    ): CancelablePromise<McpAgentDcrResponse> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/mcp/agent-dcr',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `enabled is required`,
                401: `Authentication failed`,
            },
        });
    }
    /**
     * List MCP change requests
     * List agent-authored secret change requests. Proposed values are omitted.
     * @returns ListMcpChangeRequestsResponse Change requests
     * @throws ApiError
     */
    public listMcpChangeRequests(): CancelablePromise<ListMcpChangeRequestsResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/mcp/change-requests',
            errors: {
                401: `Authentication failed`,
            },
        });
    }
    /**
     * Approve an MCP change request
     * Approve an agent secret change. Body is optional; value is required when the change has no stored proposal. Proposed values are never returned.
     * @param id
     * @param requestBody
     * @returns ApproveMcpChangeResponse Change approved
     * @throws ApiError
     */
    public approveMcpChangeRequest(
        id: string,
        requestBody?: any,
    ): CancelablePromise<ApproveMcpChangeResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/mcp/change-requests/{id}/approve',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                401: `Authentication failed`,
                403: `Only an admin or manager can approve this change`,
                422: `Secret value required`,
            },
        });
    }
}
