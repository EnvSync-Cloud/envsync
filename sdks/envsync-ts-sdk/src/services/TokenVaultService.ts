/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AccessGroupIntegration } from '../models/AccessGroupIntegration';
import type { AddAccessGroupIntegrationRequest } from '../models/AddAccessGroupIntegrationRequest';
import type { ConnectorCatalog } from '../models/ConnectorCatalog';
import type { DeleteAccessGroupQuery } from '../models/DeleteAccessGroupQuery';
import type { OAuthCallbackRequest } from '../models/OAuthCallbackRequest';
import type { OAuthStartQuery } from '../models/OAuthStartQuery';
import type { UpdateAccessGroupIntegrationRequest } from '../models/UpdateAccessGroupIntegrationRequest';
import type { UpdateAccessGroupRequest } from '../models/UpdateAccessGroupRequest';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class TokenVaultService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Get Token Vault settings
     * @returns any Token vault flag and approval policy state
     * @throws ApiError
     */
    public getTokenVaultSettings(): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/token_vault/settings',
        });
    }
    /**
     * Update Token Vault settings
     * @returns any Updated token vault flag and approval policy state
     * @throws ApiError
     */
    public setTokenVaultEnabled(): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'PUT',
            url: '/api/token_vault/settings',
        });
    }
    /**
     * List Token Vault requests
     * @returns any Request metadata
     * @throws ApiError
     */
    public listTokenVaultRequests(): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/token_vault/requests',
        });
    }
    /**
     * Authorize a Token Vault request
     * @param reference
     * @returns any Reference metadata
     * @throws ApiError
     */
    public authorizeTokenVaultRequest(
        reference: string,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/token_vault/requests/{reference}/authorize',
            path: {
                'reference': reference,
            },
        });
    }
    /**
     * Attach a project scope to Token Vault
     * @returns any Attachment created
     * @throws ApiError
     */
    public createTokenVaultAttachment(): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/token_vault/attachments',
        });
    }
    /**
     * List Token Vault names and references
     * @returns any References
     * @throws ApiError
     */
    public listTokenVaultReferences(): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/token_vault/references',
        });
    }
    /**
     * Read a Token Vault reference
     * @param reference
     * @returns any Reference
     * @throws ApiError
     */
    public getTokenVaultReference(
        reference: string,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/token_vault/references/{reference}',
            path: {
                'reference': reference,
            },
        });
    }
    /**
     * Store a collected token vault item
     * @param reference
     * @returns any Reference stored
     * @throws ApiError
     */
    public storeTokenVaultCollection(
        reference: string,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/token_vault/collections/{reference}',
            path: {
                'reference': reference,
            },
        });
    }
    /**
     * Store a session token vault item
     * @returns any Session reference stored
     * @throws ApiError
     */
    public storeTokenVaultSession(): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/token_vault/sessions',
        });
    }
    /**
     * Pre-built connector registry
     * Same versioned catalog as the dashboard. Never includes secrets.
     * @returns ConnectorCatalog Connector catalog
     * @throws ApiError
     */
    public getTokenVaultConnectorCatalog(): CancelablePromise<ConnectorCatalog> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/token_vault/connector-catalog',
        });
    }
    /**
     * Update an Access Group
     * @param name
     * @param requestBody
     * @returns any Access Group updated
     * @throws ApiError
     */
    public updateTokenVaultAccessGroup(
        name: string,
        requestBody?: UpdateAccessGroupRequest,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/token_vault/access/{name}',
            path: {
                'name': name,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Delete an Access Group
     * @param name
     * @param componentsSchemasDeleteAccessGroupQuery
     * @returns any Access Group deleted
     * @throws ApiError
     */
    public deleteTokenVaultAccessGroup(
        name: string,
        componentsSchemasDeleteAccessGroupQuery?: DeleteAccessGroupQuery,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'DELETE',
            url: '/api/token_vault/access/{name}',
            path: {
                'name': name,
            },
            query: {
                '#/components/schemas/DeleteAccessGroupQuery': componentsSchemasDeleteAccessGroupQuery,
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
    public addTokenVaultAccessIntegration(
        name: string,
        requestBody?: AddAccessGroupIntegrationRequest,
    ): CancelablePromise<AccessGroupIntegration> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/token_vault/access/{name}/integrations',
            path: {
                'name': name,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Update a connector on an Access Group
     * @param name
     * @param id
     * @param requestBody
     * @returns AccessGroupIntegration Connector updated
     * @throws ApiError
     */
    public updateTokenVaultAccessIntegration(
        name: string,
        id: string,
        requestBody?: UpdateAccessGroupIntegrationRequest,
    ): CancelablePromise<AccessGroupIntegration> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/token_vault/access/{name}/integrations/{id}',
            path: {
                'name': name,
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Start connector OAuth
     * Creates a PKCE transaction and returns the provider authorize URL. Never includes tokens or client secrets.
     * @param name
     * @param integration
     * @param componentsSchemasOAuthStartQuery
     * @returns any Authorize URL
     * @throws ApiError
     */
    public startTokenVaultAccessOAuth(
        name: string,
        integration: string,
        componentsSchemasOAuthStartQuery?: OAuthStartQuery,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/token_vault/access/{name}/oauth/{integration}/start',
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
     * Complete connector OAuth
     * Exchanges the authorization code for tokens and stores them in the vault. The response never includes tokens.
     * @param name
     * @param integration
     * @param requestBody
     * @returns any Grant stored
     * @throws ApiError
     */
    public completeTokenVaultAccessOAuth(
        name: string,
        integration: string,
        requestBody?: OAuthCallbackRequest,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/token_vault/access/{name}/oauth/{integration}/callback',
            path: {
                'name': name,
                'integration': integration,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Token Vault MCP endpoint
     * @returns any MCP result
     * @throws ApiError
     */
    public callTokenVaultMcp(): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/token_vault/mcp',
        });
    }
}
