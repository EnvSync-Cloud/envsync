/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { BindOnboardBrowserResponse } from '../models/BindOnboardBrowserResponse';
import type { CreateOnboardOrgRequest } from '../models/CreateOnboardOrgRequest';
import type { CreateOnboardOrgResponse } from '../models/CreateOnboardOrgResponse';
import type { CreateOnboardSessionRequest } from '../models/CreateOnboardSessionRequest';
import type { CreateOnboardSessionResponse } from '../models/CreateOnboardSessionResponse';
import type { CreateOnboardWebSessionRequest } from '../models/CreateOnboardWebSessionRequest';
import type { CreateOnboardWebSessionResponse } from '../models/CreateOnboardWebSessionResponse';
import type { GetOnboardSessionResponse } from '../models/GetOnboardSessionResponse';
import type { GetOnboardSessionStatusResponse } from '../models/GetOnboardSessionStatusResponse';
import type { OnboardStatusResponse } from '../models/OnboardStatusResponse';
import type { SubmitOnboardEmailRequest } from '../models/SubmitOnboardEmailRequest';
import type { SubmitOnboardEmailResponse } from '../models/SubmitOnboardEmailResponse';
import type { VerifyOnboardOtpRequest } from '../models/VerifyOnboardOtpRequest';
import type { VerifyOnboardOtpResponse } from '../models/VerifyOnboardOtpResponse';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class OnboardService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Create onboarding session
     * Start a hosted onboarding session for the CLI
     * @param requestBody
     * @returns CreateOnboardSessionResponse Session created
     * @throws ApiError
     */
    public createOnboardSession(
        requestBody?: CreateOnboardSessionRequest,
    ): CancelablePromise<CreateOnboardSessionResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/onboard/sessions',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Bad request`,
                403: `Public signup disabled`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Poll onboarding session
     * CLI poll. Never returns tokens or OTP.
     * @param id
     * @returns GetOnboardSessionResponse Session status
     * @throws ApiError
     */
    public getOnboardSession(
        id: string,
    ): CancelablePromise<GetOnboardSessionResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/onboard/sessions/{id}',
            path: {
                'id': id,
            },
            errors: {
                400: `Bad request`,
                403: `Public signup disabled`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Public onboarding status
     * Pollable state machine for agents. Authenticate with X-EnvSync-Onboard-Poll. Never returns tokens or OTP.
     * @param id
     * @returns GetOnboardSessionStatusResponse Public session status
     * @throws ApiError
     */
    public getOnboardSessionStatus(
        id: string,
    ): CancelablePromise<GetOnboardSessionStatusResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/onboard/sessions/{id}/status',
            path: {
                'id': id,
            },
            errors: {
                400: `Bad request`,
                403: `Public signup disabled`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Bind the browser to an onboarding session
     * @param id
     * @returns BindOnboardBrowserResponse Browser bound
     * @throws ApiError
     */
    public bindOnboardBrowser(
        id: string,
    ): CancelablePromise<BindOnboardBrowserResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/onboard/sessions/{id}/bind-browser',
            path: {
                'id': id,
            },
            errors: {
                400: `Bad request`,
                403: `Public signup disabled`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Send a signup or login OTP
     * @param id
     * @param requestBody
     * @returns SubmitOnboardEmailResponse OTP send acknowledged
     * @throws ApiError
     */
    public submitOnboardEmail(
        id: string,
        requestBody?: SubmitOnboardEmailRequest,
    ): CancelablePromise<SubmitOnboardEmailResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/onboard/sessions/{id}/email',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Bad request`,
                403: `Public signup disabled`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Verify the onboarding OTP
     * @param id
     * @param requestBody
     * @returns VerifyOnboardOtpResponse OTP accepted
     * @throws ApiError
     */
    public verifyOnboardOtp(
        id: string,
        requestBody?: VerifyOnboardOtpRequest,
    ): CancelablePromise<VerifyOnboardOtpResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/onboard/sessions/{id}/otp/verify',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Bad request`,
                403: `Public signup disabled`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Create the organization for a new user
     * @param id
     * @param requestBody
     * @returns CreateOnboardOrgResponse Organization created
     * @throws ApiError
     */
    public createOnboardOrg(
        id: string,
        requestBody?: CreateOnboardOrgRequest,
    ): CancelablePromise<CreateOnboardOrgResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/onboard/sessions/{id}/org',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Bad request`,
                403: `Public signup disabled`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Mint a DPoP-bound dashboard session
     * @param id
     * @param requestBody
     * @returns CreateOnboardWebSessionResponse Dashboard session issued
     * @throws ApiError
     */
    public createOnboardWebSession(
        id: string,
        requestBody?: CreateOnboardWebSessionRequest,
    ): CancelablePromise<CreateOnboardWebSessionResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/onboard/sessions/{id}/web-session',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Bad request`,
                403: `Public signup disabled`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Mark CLI device login complete
     * @param id
     * @returns OnboardStatusResponse Session completed
     * @throws ApiError
     */
    public markOnboardCliReady(
        id: string,
    ): CancelablePromise<OnboardStatusResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/onboard/sessions/{id}/cli-ready',
            path: {
                'id': id,
            },
            errors: {
                400: `Bad request`,
                403: `Public signup disabled`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Cancel an onboarding session
     * @param id
     * @returns OnboardStatusResponse Session denied
     * @throws ApiError
     */
    public denyOnboardSession(
        id: string,
    ): CancelablePromise<OnboardStatusResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/onboard/sessions/{id}/deny',
            path: {
                'id': id,
            },
            errors: {
                400: `Bad request`,
                403: `Public signup disabled`,
                500: `Internal server error`,
            },
        });
    }
}
