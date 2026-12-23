/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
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
