/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AccessGroupIntegration } from '../models/AccessGroupIntegration';
import type { AccessGroupOAuthCallbackResponse } from '../models/AccessGroupOAuthCallbackResponse';
import type { AccessGroupOAuthStartResponse } from '../models/AccessGroupOAuthStartResponse';
import type { AddAccessGroupIntegrationRequest } from '../models/AddAccessGroupIntegrationRequest';
import type { ConnectorCatalog } from '../models/ConnectorCatalog';
import type { CreateAccessGroupRequest } from '../models/CreateAccessGroupRequest';
import type { DeleteAccessGroupQuery } from '../models/DeleteAccessGroupQuery';
import type { OAuthCallbackRequest } from '../models/OAuthCallbackRequest';
import type { OAuthStartQuery } from '../models/OAuthStartQuery';
import type { UpdateAccessGroupIntegrationRequest } from '../models/UpdateAccessGroupIntegrationRequest';
import type { UpdateAccessGroupRequest } from '../models/UpdateAccessGroupRequest';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class AgentAccessService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Pre-built connector registry
     * Versioned catalog of API and MCP connector presets. Never includes secrets.
     * @returns ConnectorCatalog Connector catalog
     * @throws ApiError
     */
    public getMachineVaultConnectorCatalog(): CancelablePromise<ConnectorCatalog> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/machine_vault/connector-catalog',
        });
    }
    /**
     * List Access Groups
     * Dashboard alias for access trees. Does not require the token_vault scope.
     * @returns any Access Groups
     * @throws ApiError
     */
    public listAccessGroups(): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/machine_vault/access-groups',
        });
    }
    /**
     * Create an Access Group
     * @param requestBody
     * @returns any Access Group created
     * @throws ApiError
     */
    public createAccessGroup(
        requestBody?: CreateAccessGroupRequest,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/machine_vault/access-groups',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                403: `Manager role required, or STEP_UP_REQUIRED`,
            },
        });
    }
    /**
     * Get an Access Group
     * @param name
     * @returns any Access Group
     * @throws ApiError
     */
    public getAccessGroup(
        name: string,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/machine_vault/access-groups/{name}',
            path: {
                'name': name,
            },
        });
    }
    /**
     * Update an Access Group stamp or step-up flag
     * Group name is immutable. Patch app_id, env_type_id, and step_up_required only.
     * @param name
     * @param requestBody
     * @returns any Access Group updated
     * @throws ApiError
     */
    public updateAccessGroup(
        name: string,
        requestBody?: UpdateAccessGroupRequest,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/machine_vault/access-groups/{name}',
            path: {
                'name': name,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                403: `Manager role required, or STEP_UP_REQUIRED`,
            },
        });
    }
    /**
     * Delete an Access Group
     * Cascades connectors. Live brokers for this name then fail closed. Optional ?id= refuses the delete when the name now points at a different group.
     * @param name
     * @param componentsSchemasDeleteAccessGroupQuery
     * @returns any Access Group removed
     * @throws ApiError
     */
    public deleteAccessGroup(
        name: string,
        componentsSchemasDeleteAccessGroupQuery?: DeleteAccessGroupQuery,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'DELETE',
            url: '/api/machine_vault/access-groups/{name}',
            path: {
                'name': name,
            },
            query: {
                '#/components/schemas/DeleteAccessGroupQuery': componentsSchemasDeleteAccessGroupQuery,
            },
            errors: {
                404: `Access Group not found`,
                409: `ACCESS_TREE_CHANGED: confirmed id does not match the group at this name`,
            },
        });
    }
    /**
     * Attach a connector to an Access Group
     * @param name
     * @param requestBody
     * @returns AccessGroupIntegration Connector attached
     * @throws ApiError
     */
    public addAccessGroupIntegration(
        name: string,
        requestBody?: AddAccessGroupIntegrationRequest,
    ): CancelablePromise<AccessGroupIntegration> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/machine_vault/access-groups/{name}/integrations',
            path: {
                'name': name,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Update a connector on an Access Group
     * Set or clear a custom logo_url. Empty string clears the custom logo so a catalog preset logo is used.
     * @param name
     * @param id
     * @param requestBody
     * @returns AccessGroupIntegration Connector updated
     * @throws ApiError
     */
    public updateAccessGroupIntegration(
        name: string,
        id: string,
        requestBody?: UpdateAccessGroupIntegrationRequest,
    ): CancelablePromise<AccessGroupIntegration> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/machine_vault/access-groups/{name}/integrations/{id}',
            path: {
                'name': name,
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Remove a connector from an Access Group
     * @param name
     * @param id
     * @returns any Connector removed
     * @throws ApiError
     */
    public deleteAccessGroupIntegration(
        name: string,
        id: string,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'DELETE',
            url: '/api/machine_vault/access-groups/{name}/integrations/{id}',
            path: {
                'name': name,
                'id': id,
            },
        });
    }
    /**
     * Start connector OAuth from the dashboard
     * Same PKCE start as the CLI. Cookie sessions do not need the token_vault scope. Never includes tokens or client secrets.
     * @param name
     * @param integration
     * @param componentsSchemasOAuthStartQuery
     * @returns AccessGroupOAuthStartResponse Authorize URL
     * @throws ApiError
     */
    public startAccessGroupOAuth(
        name: string,
        integration: string,
        componentsSchemasOAuthStartQuery?: OAuthStartQuery,
    ): CancelablePromise<AccessGroupOAuthStartResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/machine_vault/access-groups/{name}/oauth/{integration}/start',
            path: {
                'name': name,
                'integration': integration,
            },
            query: {
                '#/components/schemas/OAuthStartQuery': componentsSchemasOAuthStartQuery,
            },
        });
    }
    /**
     * Complete connector OAuth from the dashboard
     * Exchanges the authorization code and stores the grant. The response never includes tokens.
     * @param name
     * @param integration
     * @param requestBody
     * @returns AccessGroupOAuthCallbackResponse Grant stored
     * @throws ApiError
     */
    public completeAccessGroupOAuth(
        name: string,
        integration: string,
        requestBody?: OAuthCallbackRequest,
    ): CancelablePromise<AccessGroupOAuthCallbackResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/machine_vault/access-groups/{name}/oauth/{integration}/callback',
            path: {
                'name': name,
                'integration': integration,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
}
