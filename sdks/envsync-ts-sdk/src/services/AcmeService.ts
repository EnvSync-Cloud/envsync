/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AcmeCertificateListResponse } from '../models/AcmeCertificateListResponse';
import type { AcmeEabCreatedResponse } from '../models/AcmeEabCreatedResponse';
import type { AcmeEabListResponse } from '../models/AcmeEabListResponse';
import type { RevokeAcmeCertificateRequest } from '../models/RevokeAcmeCertificateRequest';
import type { RevokeAcmeCertificateResponse } from '../models/RevokeAcmeCertificateResponse';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class AcmeService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Create ACME External Account Binding credentials
     * @returns AcmeEabCreatedResponse EAB created
     * @throws ApiError
     */
    public createAcmeEab(): CancelablePromise<AcmeEabCreatedResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/acme/eab',
            errors: {
                403: `Forbidden`,
            },
        });
    }
    /**
     * List ACME EAB key ids
     * @returns AcmeEabListResponse EAB keys
     * @throws ApiError
     */
    public listAcmeEab(): CancelablePromise<AcmeEabListResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/acme/eab',
        });
    }
    /**
     * List issued Internal ACME certificates
     * @returns AcmeCertificateListResponse Issued ACME certificates
     * @throws ApiError
     */
    public listAcmeCertificates(): CancelablePromise<AcmeCertificateListResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/acme/certificates',
        });
    }
    /**
     * Revoke an Internal ACME certificate
     * @param id
     * @param requestBody
     * @returns RevokeAcmeCertificateResponse Certificate revoked
     * @throws ApiError
     */
    public revokeAcmeCertificate(
        id: string,
        requestBody?: RevokeAcmeCertificateRequest,
    ): CancelablePromise<RevokeAcmeCertificateResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/acme/certificates/{id}/revoke',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Already revoked`,
                404: `Certificate not found`,
            },
        });
    }
}
