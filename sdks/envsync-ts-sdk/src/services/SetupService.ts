/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CreateFirstVisitRequest } from '../models/CreateFirstVisitRequest';
import type { CreateSetupOrgRequest } from '../models/CreateSetupOrgRequest';
import type { FirstVisitStatusResponse } from '../models/FirstVisitStatusResponse';
import type { SetupStatusResponse } from '../models/SetupStatusResponse';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class SetupService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * First-visit setup status (self-host)
     * Reports whether this install still needs its first organization. Once any organization exists, returns 409 without a setup token. While the install is empty, requires the setup token only when ENVSYNC_SETUP_TOKEN is configured.
     * @returns FirstVisitStatusResponse First-visit status
     * @throws ApiError
     */
    public getFirstVisitStatus(): CancelablePromise<FirstVisitStatusResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/setup/first-visit',
            errors: {
                401: `Invalid setup token`,
                409: `Install already has an organization`,
            },
        });
    }
    /**
     * Create the first organization on an empty self-host install
     * Guided /setup path. Closes forever with 409 once any organization exists; concurrent claims resolve to exactly one winner.
     * @param requestBody
     * @returns any Organization created
     * @throws ApiError
     */
    public createFirstVisitOrganization(
        requestBody?: CreateFirstVisitRequest,
    ): CancelablePromise<{
        message: string;
        org_id: string;
        admin_user_id: string;
        source: string;
        first_org: boolean;
    }> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/setup/first-visit',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Invalid request`,
                401: `Invalid setup token`,
                403: `Channel forbidden`,
                409: `Setup already complete or in progress`,
            },
        });
    }
    /**
     * Operator setup status (self-host)
     * @returns SetupStatusResponse Setup status
     * @throws ApiError
     */
    public getSetupStatus(): CancelablePromise<SetupStatusResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/setup/status',
            errors: {
                401: `Invalid setup token`,
            },
        });
    }
    /**
     * Create organization via operator setup token (self-host only)
     * @param requestBody
     * @returns any Organization created
     * @throws ApiError
     */
    public createSetupOrganization(
        requestBody?: CreateSetupOrgRequest,
    ): CancelablePromise<{
        message: string;
        org_id: string;
        admin_user_id: string;
        source: string;
        first_org: boolean;
    }> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/setup/org',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Invalid request`,
                401: `Invalid setup token`,
                403: `Channel forbidden`,
            },
        });
    }
}
