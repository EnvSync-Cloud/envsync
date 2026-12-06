/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CallbackResponse } from '../models/CallbackResponse';
import type { CliSessionResponse } from '../models/CliSessionResponse';
import type { LoginUrlResponse } from '../models/LoginUrlResponse';
import type { LogoutUrlResponse } from '../models/LogoutUrlResponse';
import type { WebSessionResponse } from '../models/WebSessionResponse';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class AccessService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Initiate CLI Login
     * Generate authentication URL for CLI login
     * @returns LoginUrlResponse CLI login initiated successfully.
     * @throws ApiError
     */
    public createCliLogin(): CancelablePromise<LoginUrlResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/access/cli',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Register CLI Session Device
     * Record the CLI device for a DPoP-bound access token before later session requests. The proof is signed for this request and must match the token.
     * @returns CliSessionResponse CLI device registered
     * @throws ApiError
     */
    public registerCliSession(): CancelablePromise<CliSessionResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/access/cli/session',
            errors: {
                401: `DPoP proof or session token was not accepted`,
            },
        });
    }
    /**
     * Create Web Login URL
     * Generate authentication URL for web login
     * @returns LoginUrlResponse Web login URL created successfully
     * @throws ApiError
     */
    public createWebLogin(): CancelablePromise<LoginUrlResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/access/web',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Web Login Callback
     * Handle web login callback from Atrium
     * @param code
     * @returns void
     * @throws ApiError
     */
    public callbackWebLogin(
        code: string,
    ): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/access/web/callback',
            query: {
                'code': code,
            },
            errors: {
                302: `Redirect after establishing the browser session`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Exchange Web Login Code
     * Exchange an authorization code and a DPoP proof for a browser session. The access token is returned once. The refresh token is stored in an HttpOnly cookie.
     * @param requestBody
     * @returns WebSessionResponse Browser session created
     * @throws ApiError
     */
    public exchangeWebLogin(
        requestBody: {
            code: string;
            state: string;
            device_label?: string;
        },
    ): CancelablePromise<WebSessionResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/access/web/exchange',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Invalid login state`,
                401: `DPoP proof or code exchange failed`,
            },
        });
    }
    /**
     * Refresh Web Session
     * Rotate the browser refresh cookie and return a new DPoP-bound access token. The proof is signed for the identity token endpoint.
     * @returns WebSessionResponse Access token refreshed
     * @throws ApiError
     */
    public refreshWebSession(): CancelablePromise<WebSessionResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/access/web/refresh',
            errors: {
                401: `Session expired`,
            },
        });
    }
    /**
     * Logout Web Session
     * Clear API-managed web session cookies and return the Atrium logout URL
     * @returns LogoutUrlResponse Web logout prepared successfully
     * @throws ApiError
     */
    public logoutWebLogin(): CancelablePromise<LogoutUrlResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/access/web/logout',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Create API Login URL
     * Generate authentication URL for API login
     * @returns LoginUrlResponse API login URL created successfully
     * @throws ApiError
     */
    public createApiLogin(): CancelablePromise<LoginUrlResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/access/api',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * API Login Callback
     * Handle API login callback from Atrium
     * @param code
     * @returns CallbackResponse API login callback successful
     * @throws ApiError
     */
    public callbackApiLogin(
        code: string,
    ): CancelablePromise<CallbackResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/access/api/callback',
            query: {
                'code': code,
            },
            errors: {
                500: `Internal server error`,
            },
        });
    }
}
