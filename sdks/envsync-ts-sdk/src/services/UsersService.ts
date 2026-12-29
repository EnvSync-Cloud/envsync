/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AccountMessageResponse } from '../models/AccountMessageResponse';
import type { AccountSecurityResponse } from '../models/AccountSecurityResponse';
import type { ConfirmMfaRequest } from '../models/ConfirmMfaRequest';
import type { DisableMfaRequest } from '../models/DisableMfaRequest';
import type { FinishPasskeyRequest } from '../models/FinishPasskeyRequest';
import type { MfaSetupResponse } from '../models/MfaSetupResponse';
import type { PasskeyBeginResponse } from '../models/PasskeyBeginResponse';
import type { PasskeysResponse } from '../models/PasskeysResponse';
import type { PasskeyView } from '../models/PasskeyView';
import type { ProductTourEventRequest } from '../models/ProductTourEventRequest';
import type { ProductTourState } from '../models/ProductTourState';
import type { RenamePasskeyRequest } from '../models/RenamePasskeyRequest';
import type { SetOwnPasswordRequest } from '../models/SetOwnPasswordRequest';
import type { UpdateRoleRequest } from '../models/UpdateRoleRequest';
import type { UpdateUserRequest } from '../models/UpdateUserRequest';
import type { UserResponse } from '../models/UserResponse';
import type { UsersResponse } from '../models/UsersResponse';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class UsersService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Get the current account's sign-in settings
     * Name parts, whether a password is set, authenticator status, and linked sign-in methods.
     * @returns AccountSecurityResponse Account security
     * @throws ApiError
     */
    public getAccountSecurity(): CancelablePromise<AccountSecurityResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/user/me/security',
        });
    }
    /**
     * Set a password when the account does not have one
     * @param requestBody
     * @returns AccountMessageResponse Password set
     * @throws ApiError
     */
    public setOwnPassword(
        requestBody: SetOwnPasswordRequest,
    ): CancelablePromise<AccountMessageResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/user/me/password',
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Start authenticator enrollment
     * Returns a one-time otpauth URL, QR image, and secret. The secret is not stored in the audit log.
     * @returns MfaSetupResponse Enrollment started
     * @throws ApiError
     */
    public setupMfa(): CancelablePromise<MfaSetupResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/user/me/mfa/setup',
        });
    }
    /**
     * Confirm authenticator enrollment
     * @param requestBody
     * @returns AccountMessageResponse Authenticator enabled
     * @throws ApiError
     */
    public confirmMfa(
        requestBody: ConfirmMfaRequest,
    ): CancelablePromise<AccountMessageResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/user/me/mfa/confirm',
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Turn off the authenticator
     * @param requestBody
     * @returns AccountMessageResponse Authenticator disabled
     * @throws ApiError
     */
    public disableMfa(
        requestBody: DisableMfaRequest,
    ): CancelablePromise<AccountMessageResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/user/me/mfa/disable',
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * List passkeys for the current account
     * @returns PasskeysResponse Enrolled passkeys
     * @throws ApiError
     */
    public listPasskeys(): CancelablePromise<PasskeysResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/user/me/passkeys',
        });
    }
    /**
     * Start passkey enrollment
     * @returns PasskeyBeginResponse WebAuthn creation options
     * @throws ApiError
     */
    public beginPasskeyRegister(): CancelablePromise<PasskeyBeginResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/user/me/passkeys/register/begin',
        });
    }
    /**
     * Finish passkey enrollment
     * @param requestBody
     * @returns PasskeyView Passkey enrolled
     * @throws ApiError
     */
    public finishPasskeyRegister(
        requestBody: FinishPasskeyRequest,
    ): CancelablePromise<PasskeyView> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/user/me/passkeys/register/finish',
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Rename a passkey
     * @param id
     * @param requestBody
     * @returns AccountMessageResponse Passkey renamed
     * @throws ApiError
     */
    public renamePasskey(
        id: string,
        requestBody: RenamePasskeyRequest,
    ): CancelablePromise<AccountMessageResponse> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/user/me/passkeys/{id}',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Remove a passkey
     * @param id
     * @returns AccountMessageResponse Passkey removed
     * @throws ApiError
     */
    public deletePasskey(
        id: string,
    ): CancelablePromise<AccountMessageResponse> {
        return this.httpRequest.request({
            method: 'DELETE',
            url: '/api/user/me/passkeys/{id}',
            path: {
                'id': id,
            },
        });
    }
    /**
     * Get All Users
     * Retrieve all users in the organization
     * @returns UsersResponse Users retrieved successfully
     * @throws ApiError
     */
    public getUsers(): CancelablePromise<UsersResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/user',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Get User by ID
     * Retrieve a specific user by their ID
     * @param id
     * @returns UserResponse User retrieved successfully
     * @throws ApiError
     */
    public getUserById(
        id: string,
    ): CancelablePromise<UserResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/user/{id}',
            path: {
                'id': id,
            },
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Update User
     * Update a user's profile information
     * @param id
     * @param requestBody
     * @returns UserResponse User updated successfully
     * @throws ApiError
     */
    public updateUser(
        id: string,
        requestBody?: UpdateUserRequest,
    ): CancelablePromise<UserResponse> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/user/{id}',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Delete User
     * Delete a user from the organization (Admin only)
     * @param id
     * @returns UserResponse User deleted successfully
     * @throws ApiError
     */
    public deleteUser(
        id: string,
    ): CancelablePromise<UserResponse> {
        return this.httpRequest.request({
            method: 'DELETE',
            url: '/api/user/{id}',
            path: {
                'id': id,
            },
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Update User Role
     * Update a user's role (Admin only)
     * @param id
     * @param requestBody
     * @returns UserResponse User role updated successfully
     * @throws ApiError
     */
    public updateUserRole(
        id: string,
        requestBody?: UpdateRoleRequest,
    ): CancelablePromise<UserResponse> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/user/role/{id}',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Email a password reset
     * Emails a reset link. The account owner can reset their own password. Managing another user requires can_manage_users.
     * @param id
     * @returns UserResponse Password update request sent successfully
     * @throws ApiError
     */
    public updatePassword(
        id: string,
    ): CancelablePromise<UserResponse> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/user/password/{id}',
            path: {
                'id': id,
            },
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Get the current user's product tour state
     * Whether the product tour is enabled by its feature flag, the per-user tour state stored server-side, and the tour steps the organization can see.
     * @returns ProductTourState Product tour state
     * @throws ApiError
     */
    public getProductTourState(): CancelablePromise<ProductTourState> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/product_tour',
            errors: {
                401: `Unauthorized`,
            },
        });
    }
    /**
     * Record a product tour event for the current user
     * Persists skip, finish and dismiss per user on the server. Terminal states are kept, so replaying the tour never auto-starts it again.
     * @param requestBody
     * @returns ProductTourState Product tour state after the event
     * @throws ApiError
     */
    public recordProductTourEvent(
        requestBody?: ProductTourEventRequest,
    ): CancelablePromise<ProductTourState> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/product_tour/event',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Invalid event`,
                401: `Unauthorized`,
            },
        });
    }
}
