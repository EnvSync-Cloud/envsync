/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AcmeCertificateListResponse } from '../models/AcmeCertificateListResponse';
import type { AcmeEabCreatedResponse } from '../models/AcmeEabCreatedResponse';
import type { AcmeEabListResponse } from '../models/AcmeEabListResponse';
import type { PublicAcmeAccount } from '../models/PublicAcmeAccount';
import type { PublicAcmeDirectory } from '../models/PublicAcmeDirectory';
import type { PublicAcmeOrder } from '../models/PublicAcmeOrder';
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
    /**
     * ACME directory
     * RFC 8555 directory for the organization's Internal ACME server.
     * @param orgSlug
     * @returns PublicAcmeDirectory ACME directory
     * @throws ApiError
     */
    public getPublicAcmeDirectory(
        orgSlug: string,
    ): CancelablePromise<PublicAcmeDirectory> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/acme/{orgSlug}/directory',
            path: {
                'orgSlug': orgSlug,
            },
        });
    }
    /**
     * ACME new nonce
     * Issues a Replay-Nonce. HEAD is also accepted.
     * @param orgSlug
     * @returns void
     * @throws ApiError
     */
    public getPublicAcmeNonce(
        orgSlug: string,
    ): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/acme/{orgSlug}/new-nonce',
            path: {
                'orgSlug': orgSlug,
            },
        });
    }
    /**
     * ACME new account
     * Flattened JWS (application/jose+json). External Account Binding is required.
     * @param orgSlug
     * @param requestBody
     * @returns PublicAcmeAccount Account created
     * @throws ApiError
     */
    public createPublicAcmeAccount(
        orgSlug: string,
        requestBody: {
            /**
             * Base64url-encoded JWS protected header
             */
            protected: string;
            /**
             * Base64url-encoded JWS payload
             */
            payload: string;
            /**
             * Base64url-encoded JWS signature
             */
            signature: string;
        },
    ): CancelablePromise<PublicAcmeAccount> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/acme/{orgSlug}/new-account',
            path: {
                'orgSlug': orgSlug,
            },
            body: requestBody,
            mediaType: 'application/jose+json',
        });
    }
    /**
     * ACME new order
     * Flattened JWS (application/jose+json) whose payload includes identifiers.
     * @param orgSlug
     * @param requestBody
     * @returns PublicAcmeOrder Order created
     * @throws ApiError
     */
    public createPublicAcmeOrder(
        orgSlug: string,
        requestBody: {
            /**
             * Base64url-encoded JWS protected header
             */
            protected: string;
            /**
             * Base64url-encoded JWS payload
             */
            payload: string;
            /**
             * Base64url-encoded JWS signature
             */
            signature: string;
        },
    ): CancelablePromise<PublicAcmeOrder> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/acme/{orgSlug}/new-order',
            path: {
                'orgSlug': orgSlug,
            },
            body: requestBody,
            mediaType: 'application/jose+json',
        });
    }
    /**
     * ACME finalize order
     * Flattened JWS (application/jose+json) whose payload includes the CSR.
     * @param orgSlug
     * @param orderId
     * @param requestBody
     * @returns PublicAcmeOrder Order finalized
     * @throws ApiError
     */
    public finalizePublicAcmeOrder(
        orgSlug: string,
        orderId: string,
        requestBody: {
            /**
             * Base64url-encoded JWS protected header
             */
            protected: string;
            /**
             * Base64url-encoded JWS payload
             */
            payload: string;
            /**
             * Base64url-encoded JWS signature
             */
            signature: string;
        },
    ): CancelablePromise<PublicAcmeOrder> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/acme/{orgSlug}/order/{orderId}/finalize',
            path: {
                'orgSlug': orgSlug,
                'orderId': orderId,
            },
            body: requestBody,
            mediaType: 'application/jose+json',
        });
    }
    /**
     * ACME certificate
     * PEM certificate chain for a valid order.
     * @param orgSlug
     * @param orderId
     * @returns string PEM certificate chain
     * @throws ApiError
     */
    public getPublicAcmeCertificate(
        orgSlug: string,
        orderId: string,
    ): CancelablePromise<string> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/acme/{orgSlug}/order/{orderId}/cert',
            path: {
                'orgSlug': orgSlug,
                'orderId': orderId,
            },
        });
    }
    /**
     * ACME revoke certificate
     * Flattened JWS (application/jose+json) whose payload includes the certificate.
     * @param orgSlug
     * @param requestBody
     * @returns any Certificate revoked
     * @throws ApiError
     */
    public revokePublicAcmeCertificate(
        orgSlug: string,
        requestBody: {
            /**
             * Base64url-encoded JWS protected header
             */
            protected: string;
            /**
             * Base64url-encoded JWS payload
             */
            payload: string;
            /**
             * Base64url-encoded JWS signature
             */
            signature: string;
        },
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/acme/{orgSlug}/revoke-cert',
            path: {
                'orgSlug': orgSlug,
            },
            body: requestBody,
            mediaType: 'application/jose+json',
        });
    }
}
