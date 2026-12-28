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
