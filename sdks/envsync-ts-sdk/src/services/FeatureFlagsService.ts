/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { FeatureFlagsResponse } from '../models/FeatureFlagsResponse';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class FeatureFlagsService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Get Feature Flags
     * Feature flags resolved for the signed-in organization. The session org is the only evaluation key; a query or body org id is ignored. Values come from the self-hosted Flagsmith service and default to off when it is unreachable. Flags never change plan or entitlement gating. The response carries no key material, no override rules, and no other tenant's values.
     * @returns FeatureFlagsResponse Flags evaluated for the session organization
     * @throws ApiError
     */
    public getFeatureFlags(): CancelablePromise<FeatureFlagsResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/feature_flag',
            errors: {
                401: `Unauthorized`,
                500: `Internal server error`,
            },
        });
    }
}
