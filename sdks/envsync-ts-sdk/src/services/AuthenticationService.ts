/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ApproveSessionDeviceResponse } from '../models/ApproveSessionDeviceResponse';
import type { LogoutCliRequest } from '../models/LogoutCliRequest';
import type { LogoutCliResponse } from '../models/LogoutCliResponse';
import type { RevokeSessionDeviceResponse } from '../models/RevokeSessionDeviceResponse';
import type { SessionDeviceList } from '../models/SessionDeviceList';
import type { WhoAmIResponse } from '../models/WhoAmIResponse';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class AuthenticationService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Exchange an Atrium social ticket and resolve EnvSync memberships
     * Server-side exchanges the Atrium ticket, returns the verified social profile alongside the directory subject's EnvSync memberships. Zero memberships yields an onboard token; one auto-signs-in; many triggers a chooser. Never mints a directory user.
     * @param requestBody
     * @returns any Continue payload for the landing card
     * @throws ApiError
     */
    public continueSocialSignIn(
        requestBody?: {
            ticket: string;
        },
    ): CancelablePromise<{
        status: 'error' | 'onboard' | 'login' | 'choose';
        provider?: string;
        user_id?: string;
        email?: string;
        email_verified?: boolean;
        given_name?: string;
        family_name?: string;
        error_code?: string;
        memberships?: Array<{
            user_id: string;
            org_id: string;
            org_name: string;
            org_slug: string;
            role_id: string;
            role_name: string;
            is_admin: boolean;
            is_master: boolean;
        }>;
        continue_token?: string;
    }> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/auth/social/continue',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Ticket missing or malformed`,
                502: `Atrium ticket exchange failed`,
            },
        });
    }
    /**
     * Create the first organization for a verified social identity
     * Called after `continue` returned `status=onboard`. Creates the organization, default roles, system CA, and admin membership for the Atrium directory subject carried by the continue token. Never inserts a second directory user.
     * @param requestBody
     * @returns any Organization provisioned
     * @throws ApiError
     */
    public socialOnboardOrganization(
        requestBody?: {
            continue_token: string;
            organization_name: string;
            full_name: string;
        },
    ): CancelablePromise<{
        ready: boolean;
        org_id: string;
        user_id: string;
    }> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/auth/social/onboard',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                401: `Continue token missing, expired, or tampered`,
                409: `Another onboard is in progress or the subject already has a membership`,
                503: `Single-use / onboard-lock store is temporarily unavailable`,
            },
        });
    }
    /**
     * Pin a chosen membership before the authorize hop
     * Called when the landing card's chooser has more than one membership. Returns an opaque pin id for this tab. The tab sends that id on its own createWebLogin request. The server binds the choice to that request's OAuth state. A second tab has its own pin and cannot overwrite this one.
     * @param requestBody
     * @returns any Membership pinned
     * @throws ApiError
     */
    public socialSelectTenant(
        requestBody?: {
            continue_token: string;
            user_id: string;
        },
    ): CancelablePromise<{
        ready: boolean;
        pin: string;
    }> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/auth/social/select',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                401: `Continue token missing, expired, replayed, or tampered`,
                403: `Chosen membership is not owned by the continue token subject`,
                503: `Short-lived selection store is temporarily unavailable`,
            },
        });
    }
    /**
     * Get Current User
     * Retrieve the current authenticated user's information and their organization details
     * @returns WhoAmIResponse User information retrieved successfully
     * @throws ApiError
     */
    public whoami(): CancelablePromise<WhoAmIResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/auth/me',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Create Organization
     * Create a new organization for the current hosted web session and switch into it. Hosted only; self-host always 403.
     * @param requestBody
     * @returns WhoAmIResponse Organization created successfully
     * @throws ApiError
     */
    public createOrganization(
        requestBody?: {
            name: string;
        },
    ): CancelablePromise<WhoAmIResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/auth/create-organization',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Invalid request`,
                401: `Cookie session required`,
                403: `Not allowed on this deployment (e.g. self-host)`,
                409: `Organization slug conflict or org limit reached`,
            },
        });
    }
    /**
     * List Signed-in Devices
     * List browser and CLI sessions bound to the current user. The access token's device key is marked current.
     * @returns SessionDeviceList Signed-in devices
     * @throws ApiError
     */
    public listSessionDevices(): CancelablePromise<SessionDeviceList> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/auth/sessions',
        });
    }
    /**
     * Approve a Device
     * Mark a pending CLI device active for the current user. Available when device approval is on for the organization.
     * @param deviceId
     * @returns ApproveSessionDeviceResponse Device approved
     * @throws ApiError
     */
    public approveSessionDevice(
        deviceId: string,
    ): CancelablePromise<ApproveSessionDeviceResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/auth/sessions/{deviceId}/approve',
            path: {
                'deviceId': deviceId,
            },
            errors: {
                404: `Device not found`,
            },
        });
    }
    /**
     * Sign Out a Device
     * Reject further API calls from a device key. Signing out this browser also clears its refresh cookie.
     * @param deviceId
     * @returns RevokeSessionDeviceResponse Device signed out
     * @throws ApiError
     */
    public revokeSessionDevice(
        deviceId: string,
    ): CancelablePromise<RevokeSessionDeviceResponse> {
        return this.httpRequest.request({
            method: 'DELETE',
            url: '/api/auth/sessions/{deviceId}',
            path: {
                'deviceId': deviceId,
            },
            errors: {
                404: `Device not found`,
            },
        });
    }
    /**
     * Switch Active Organization
     * Switch the active organization membership for the current web session
     * @param requestBody
     * @returns WhoAmIResponse Active organization switched successfully
     * @throws ApiError
     */
    public switchOrg(
        requestBody?: {
            org_id: string;
        },
    ): CancelablePromise<WhoAmIResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/auth/switch-org',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Invalid request`,
                401: `Cookie session required`,
                403: `User does not belong to the requested organization`,
            },
        });
    }
    /**
     * Revoke CLI Session
     * Revoke the caller's directory access and refresh tokens and the DPoP session_devices row. Local CLI cleanup still runs if this call fails.
     * @param requestBody
     * @returns LogoutCliResponse Directory token and device row revoked
     * @throws ApiError
     */
    public logoutCliSession(
        requestBody?: LogoutCliRequest,
    ): CancelablePromise<LogoutCliResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/auth/logout',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                502: `Directory token revoke failed; device row may still be revoked`,
            },
        });
    }
}
