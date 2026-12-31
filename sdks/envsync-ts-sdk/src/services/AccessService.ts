/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CallbackResponse } from '../models/CallbackResponse';
import type { CliSessionResponse } from '../models/CliSessionResponse';
import type { LoginUrlResponse } from '../models/LoginUrlResponse';
import type { LogoutUrlResponse } from '../models/LogoutUrlResponse';
import type { RefreshWebSessionRequest } from '../models/RefreshWebSessionRequest';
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
     * Generate an authentication URL for web login. Optional query social_pin is the opaque id returned by POST /api/auth/social/select for this tab. When it is present, the pin must still be in the selection store or the request fails closed and no authorize URL is issued.
     * @param socialPin Opaque per-tab pin from the social organization chooser. Omit for sign-in that did not go through the chooser.
     * @returns LoginUrlResponse Web login URL created successfully
     * @throws ApiError
     */
    public createWebLogin(
        socialPin?: string,
    ): CancelablePromise<LoginUrlResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/access/web',
            query: {
                'social_pin': socialPin,
            },
            errors: {
                401: `Presented social pin is missing, expired, or already consumed`,
                500: `Internal server error`,
                503: `Selection store is temporarily unavailable`,
            },
        });
    }
    /**
     * Exchange Web Login Code
     * Exchange an authorization code and a DPoP proof for a browser session. PKCE password-code exchange sends code and code_verifier; state is optional. The browser state-cookie flow sends code and state. The access token is returned once. The refresh token is stored in an HttpOnly cookie.
     * @param requestBody
     * @returns WebSessionResponse Browser session created
     * @throws ApiError
     */
    public exchangeWebLogin(
        requestBody: {
            code: string;
            state?: string;
            code_verifier?: string;
            redirect_uri?: string;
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
     * Rotate the browser refresh cookie and return a new DPoP-bound access token. The proof is signed for the identity token endpoint. Optional JSON body may include device_label.
     * @param requestBody
     * @returns WebSessionResponse Access token refreshed
     * @throws ApiError
     */
    public refreshWebSession(
        requestBody?: RefreshWebSessionRequest,
    ): CancelablePromise<WebSessionResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/access/web/refresh',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                401: `Session expired`,
            },
        });
    }
    /**
     * Logout Web Session
     * Clear API-managed web session cookies and return the identity logout URL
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
     * Handle the API login callback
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
