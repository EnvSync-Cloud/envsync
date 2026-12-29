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
import type { CreateTokenVaultAttachmentRequest } from '../models/CreateTokenVaultAttachmentRequest';
import type { DeleteAccessGroupQuery } from '../models/DeleteAccessGroupQuery';
import type { DeleteTokenVaultAccessIntegrationResponse } from '../models/DeleteTokenVaultAccessIntegrationResponse';
import type { InjectTokenVaultAccessRequest } from '../models/InjectTokenVaultAccessRequest';
import type { InjectTokenVaultAccessResponse } from '../models/InjectTokenVaultAccessResponse';
import type { ListTokenVaultAccessQuery } from '../models/ListTokenVaultAccessQuery';
import type { ListTokenVaultAccessResponse } from '../models/ListTokenVaultAccessResponse';
import type { ListTokenVaultRequestsResponse } from '../models/ListTokenVaultRequestsResponse';
import type { OAuthCallbackRequest } from '../models/OAuthCallbackRequest';
import type { OAuthStartQuery } from '../models/OAuthStartQuery';
import type { ResolveTokenVaultAccessEnvResponse } from '../models/ResolveTokenVaultAccessEnvResponse';
import type { SetTokenVaultEnabledRequest } from '../models/SetTokenVaultEnabledRequest';
import type { StoreTokenVaultCollectionRequest } from '../models/StoreTokenVaultCollectionRequest';
import type { StoreTokenVaultSessionRequest } from '../models/StoreTokenVaultSessionRequest';
import type { TokenVaultAccessGroup } from '../models/TokenVaultAccessGroup';
import type { TokenVaultAttachment } from '../models/TokenVaultAttachment';
import type { TokenVaultFlags } from '../models/TokenVaultFlags';
import type { TokenVaultPublicItem } from '../models/TokenVaultPublicItem';
import type { UpdateAccessGroupIntegrationRequest } from '../models/UpdateAccessGroupIntegrationRequest';
import type { UpdateAccessGroupRequest } from '../models/UpdateAccessGroupRequest';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class TokenVaultService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Get Token Vault settings
     * @returns TokenVaultFlags Token vault flag and approval policy state
     * @throws ApiError
     */
    public getTokenVaultSettings(): CancelablePromise<TokenVaultFlags> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/token_vault/settings',
        });
    }
    /**
     * Update Token Vault settings
     * @param requestBody
     * @returns TokenVaultFlags Updated token vault flag and approval policy state
     * @throws ApiError
     */
    public setTokenVaultEnabled(
        requestBody?: SetTokenVaultEnabledRequest,
    ): CancelablePromise<TokenVaultFlags> {
        return this.httpRequest.request({
            method: 'PUT',
            url: '/api/token_vault/settings',
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * List Token Vault requests
     * @returns ListTokenVaultRequestsResponse Request metadata
     * @throws ApiError
     */
    public listTokenVaultRequests(): CancelablePromise<ListTokenVaultRequestsResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/token_vault/requests',
        });
    }
    /**
     * Authorize a Token Vault request
     * Optional JSON object. Sending value, secret, plaintext, or resolved is rejected with TOKEN_VAULT_VALUE_REJECTED.
     * @param reference
     * @param requestBody
     * @returns TokenVaultPublicItem Reference metadata
     * @throws ApiError
     */
    public authorizeTokenVaultRequest(
        reference: string,
        requestBody?: Record<string, any>,
    ): CancelablePromise<TokenVaultPublicItem> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/token_vault/requests/{reference}/authorize',
            path: {
                'reference': reference,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Attach a project scope to Token Vault
     * @param requestBody
     * @returns TokenVaultAttachment Attachment created
     * @throws ApiError
     */
    public createTokenVaultAttachment(
        requestBody?: CreateTokenVaultAttachmentRequest,
    ): CancelablePromise<TokenVaultAttachment> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/token_vault/attachments',
            body: requestBody,
            mediaType: 'application/json',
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
     * @param requestBody
     * @returns TokenVaultPublicItem Reference stored
     * @throws ApiError
     */
    public storeTokenVaultCollection(
        reference: string,
        requestBody?: StoreTokenVaultCollectionRequest,
    ): CancelablePromise<TokenVaultPublicItem> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/token_vault/collections/{reference}',
            path: {
                'reference': reference,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Store a session token vault item
     * @param requestBody
     * @returns TokenVaultPublicItem Session reference stored
     * @throws ApiError
     */
    public storeTokenVaultSession(
        requestBody?: StoreTokenVaultSessionRequest,
    ): CancelablePromise<TokenVaultPublicItem> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/token_vault/sessions',
            body: requestBody,
            mediaType: 'application/json',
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
     * List Token Vault access groups
     * @param componentsSchemasListTokenVaultAccessQuery
     * @returns ListTokenVaultAccessResponse Access groups
     * @throws ApiError
     */
    public listTokenVaultAccess(
        componentsSchemasListTokenVaultAccessQuery?: ListTokenVaultAccessQuery,
    ): CancelablePromise<ListTokenVaultAccessResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/token_vault/access',
            query: {
                '#/components/schemas/ListTokenVaultAccessQuery': componentsSchemasListTokenVaultAccessQuery,
            },
        });
    }
    /**
     * Create a Token Vault access group
     * @param requestBody
     * @returns TokenVaultAccessGroup Access group created
     * @throws ApiError
     */
    public createTokenVaultAccess(
        requestBody?: CreateAccessGroupRequest,
    ): CancelablePromise<TokenVaultAccessGroup> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/token_vault/access',
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Get a Token Vault access group
     * @param name
     * @returns TokenVaultAccessGroup Access group
     * @throws ApiError
     */
    public getTokenVaultAccess(
        name: string,
    ): CancelablePromise<TokenVaultAccessGroup> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/token_vault/access/{name}',
            path: {
                'name': name,
            },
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
     * Remove a connector from a Token Vault access group
     * @param name
     * @param id
     * @returns DeleteTokenVaultAccessIntegrationResponse Connector removed
     * @throws ApiError
     */
    public deleteTokenVaultAccessIntegration(
        name: string,
        id: string,
    ): CancelablePromise<DeleteTokenVaultAccessIntegrationResponse> {
        return this.httpRequest.request({
            method: 'DELETE',
            url: '/api/token_vault/access/{name}/integrations/{id}',
            path: {
                'name': name,
                'id': id,
            },
        });
    }
    /**
     * Inject Token Vault access for a host
     * Resolve headers and query for one host on an access group. Requires host.
     * @param name
     * @param requestBody
     * @returns InjectTokenVaultAccessResponse Injection result
     * @throws ApiError
     */
    public injectTokenVaultAccess(
        name: string,
        requestBody?: InjectTokenVaultAccessRequest,
    ): CancelablePromise<InjectTokenVaultAccessResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/token_vault/access/{name}/inject',
            path: {
                'name': name,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Resolve Token Vault access environment
     * Return env vars and MCP connector material for an access group. Body is unused.
     * @param name
     * @returns ResolveTokenVaultAccessEnvResponse Resolved environment
     * @throws ApiError
     */
    public resolveTokenVaultAccessEnv(
        name: string,
    ): CancelablePromise<ResolveTokenVaultAccessEnvResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/token_vault/access/{name}/env',
            path: {
                'name': name,
            },
        });
    }
    /**
     * Start connector OAuth
     * Creates a PKCE transaction and returns the provider authorize URL. Never includes tokens or client secrets.
     * @param name
     * @param integration
     * @param componentsSchemasOAuthStartQuery
     * @returns AccessGroupOAuthStartResponse Authorize URL
     * @throws ApiError
     */
    public startTokenVaultAccessOAuth(
        name: string,
        integration: string,
        componentsSchemasOAuthStartQuery?: OAuthStartQuery,
    ): CancelablePromise<AccessGroupOAuthStartResponse> {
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
     * @returns AccessGroupOAuthCallbackResponse Grant stored
     * @throws ApiError
     */
    public completeTokenVaultAccessOAuth(
        name: string,
        integration: string,
        requestBody?: OAuthCallbackRequest,
    ): CancelablePromise<AccessGroupOAuthCallbackResponse> {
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
     * JSON-RPC 2.0 tools/call for Token Vault. method is required. Notifications (jsonrpc 2.0 without id) return 202.
     * @param requestBody
     * @returns any MCP result
     * @throws ApiError
     */
    public callTokenVaultMcp(
        requestBody: Record<string, any>,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/token_vault/mcp',
            body: requestBody,
            mediaType: 'application/json',
        });
    }
}
