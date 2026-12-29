/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AddEgressHostRequest } from '../models/AddEgressHostRequest';
import type { CleanupResponse } from '../models/CleanupResponse';
import type { CreateDynamicSecretEngineRequest } from '../models/CreateDynamicSecretEngineRequest';
import type { CreateDynamicSecretLeaseRequest } from '../models/CreateDynamicSecretLeaseRequest';
import type { CreateVaultPolicyRequest } from '../models/CreateVaultPolicyRequest';
import type { DeleteEgressHostResponse } from '../models/DeleteEgressHostResponse';
import type { DeleteVaultPolicyResponse } from '../models/DeleteVaultPolicyResponse';
import type { DynamicSecretEngineResponse } from '../models/DynamicSecretEngineResponse';
import type { DynamicSecretEnginesResponse } from '../models/DynamicSecretEnginesResponse';
import type { DynamicSecretLeaseResponse } from '../models/DynamicSecretLeaseResponse';
import type { DynamicSecretLeasesResponse } from '../models/DynamicSecretLeasesResponse';
import type { EgressHostResponse } from '../models/EgressHostResponse';
import type { EgressHostsResponse } from '../models/EgressHostsResponse';
import type { ErrorResponse } from '../models/ErrorResponse';
import type { RevokeLeaseResponse } from '../models/RevokeLeaseResponse';
import type { UpdateDynamicSecretEngineRequest } from '../models/UpdateDynamicSecretEngineRequest';
import type { UpdateVaultPolicyRequest } from '../models/UpdateVaultPolicyRequest';
import type { VaultPoliciesResponse } from '../models/VaultPoliciesResponse';
import type { VaultPolicyResponse } from '../models/VaultPolicyResponse';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class DynamicSecretsService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Create Dynamic Secret Engine
     * Create a new dynamic secret engine for short-lived credential generation
     * @param requestBody
     * @returns DynamicSecretEngineResponse Engine created successfully
     * @throws ApiError
     */
    public createDynamicSecretEngine(
        requestBody?: CreateDynamicSecretEngineRequest,
    ): CancelablePromise<DynamicSecretEngineResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/dynamic_secret/engines',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Validation error`,
                409: `Engine name conflict`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Get All Dynamic Secret Engines
     * Retrieve all dynamic secret engines for the organization
     * @returns DynamicSecretEnginesResponse Engines retrieved successfully
     * @throws ApiError
     */
    public getAllDynamicSecretEngines(): CancelablePromise<DynamicSecretEnginesResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/dynamic_secret/engines',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Get Dynamic Secret Engine
     * Retrieve a specific dynamic secret engine by ID
     * @param id
     * @returns DynamicSecretEngineResponse Engine retrieved successfully
     * @throws ApiError
     */
    public getDynamicSecretEngine(
        id: string,
    ): CancelablePromise<DynamicSecretEngineResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/dynamic_secret/engines/{id}',
            path: {
                'id': id,
            },
            errors: {
                404: `Engine not found`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Update Dynamic Secret Engine
     * Update an existing dynamic secret engine
     * @param id
     * @param requestBody
     * @returns DynamicSecretEngineResponse Engine updated successfully
     * @throws ApiError
     */
    public updateDynamicSecretEngine(
        id: string,
        requestBody?: UpdateDynamicSecretEngineRequest,
    ): CancelablePromise<DynamicSecretEngineResponse> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/v1/manage/dynamic_secret/engines/{id}',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                404: `Engine not found`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Delete Dynamic Secret Engine
     * Delete a dynamic secret engine (must have no active leases)
     * @param id
     * @returns ErrorResponse Engine deleted successfully
     * @throws ApiError
     */
    public deleteDynamicSecretEngine(
        id: string,
    ): CancelablePromise<ErrorResponse> {
        return this.httpRequest.request({
            method: 'DELETE',
            url: '/api/v1/manage/dynamic_secret/engines/{id}',
            path: {
                'id': id,
            },
            errors: {
                404: `Engine not found`,
                409: `Engine has active leases`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Create Dynamic Secret Lease
     * Generate short-lived credentials by creating a lease on an engine
     * @param id
     * @param requestBody
     * @returns DynamicSecretLeaseResponse Lease created successfully
     * @throws ApiError
     */
    public createDynamicSecretLease(
        id: string,
        requestBody?: CreateDynamicSecretLeaseRequest,
    ): CancelablePromise<DynamicSecretLeaseResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/dynamic_secret/engines/{id}/leases',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `Validation error`,
                404: `Engine not found`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Get Leases for Engine
     * Retrieve all leases for a specific dynamic secret engine
     * @param id
     * @returns DynamicSecretLeasesResponse Leases retrieved successfully
     * @throws ApiError
     */
    public getDynamicSecretLeases(
        id: string,
    ): CancelablePromise<DynamicSecretLeasesResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/dynamic_secret/engines/{id}/leases',
            path: {
                'id': id,
            },
            errors: {
                404: `Engine not found`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Get Dynamic Secret Lease
     * Retrieve a specific lease by ID
     * @param leaseId
     * @returns DynamicSecretLeaseResponse Lease retrieved successfully
     * @throws ApiError
     */
    public getDynamicSecretLease(
        leaseId: string,
    ): CancelablePromise<DynamicSecretLeaseResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/dynamic_secret/leases/{leaseId}',
            path: {
                'leaseId': leaseId,
            },
            errors: {
                404: `Lease not found`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Revoke Dynamic Secret Lease
     * Revoke a lease and its associated credentials
     * @param leaseId
     * @returns RevokeLeaseResponse Lease revoked successfully
     * @throws ApiError
     */
    public revokeDynamicSecretLease(
        leaseId: string,
    ): CancelablePromise<RevokeLeaseResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/dynamic_secret/leases/{leaseId}/revoke',
            path: {
                'leaseId': leaseId,
            },
            errors: {
                404: `Lease not found`,
                409: `Lease already revoked`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Cleanup Expired Leases
     * Mark all expired leases as revoked (admin operation)
     * @returns CleanupResponse Cleanup completed
     * @throws ApiError
     */
    public cleanupExpiredLeases(): CancelablePromise<CleanupResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/dynamic_secret/leases/cleanup',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * List Vault Access Policies
     * List the deny-by-default access policies for Agent Vault actions
     * @returns VaultPoliciesResponse Policies retrieved successfully
     * @throws ApiError
     */
    public listVaultAccessPolicies(): CancelablePromise<VaultPoliciesResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/dynamic_secret/policies',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Create Vault Access Policy
     * Allow an identity to issue, use, revoke, rotate or inject a dynamic credential
     * @param requestBody
     * @returns VaultPolicyResponse Policy created successfully
     * @throws ApiError
     */
    public createVaultAccessPolicy(
        requestBody?: CreateVaultPolicyRequest,
    ): CancelablePromise<VaultPolicyResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/dynamic_secret/policies',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation error`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Update Vault Access Policy
     * Update a deny-by-default vault access policy for dynamic-secret engines. Distinct from Agent Vault machine-identity policies.
     * @param policyId
     * @param requestBody
     * @returns VaultPolicyResponse Policy updated successfully
     * @throws ApiError
     */
    public updateVaultAccessPolicy(
        policyId: string,
        requestBody?: UpdateVaultPolicyRequest,
    ): CancelablePromise<VaultPolicyResponse> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/v1/manage/dynamic_secret/policies/{policyId}',
            path: {
                'policyId': policyId,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Validation error`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Delete Vault Access Policy
     * Remove an access policy (the subject is denied again)
     * @param policyId
     * @returns DeleteVaultPolicyResponse Policy deleted successfully
     * @throws ApiError
     */
    public deleteVaultAccessPolicy(
        policyId: string,
    ): CancelablePromise<DeleteVaultPolicyResponse> {
        return this.httpRequest.request({
            method: 'DELETE',
            url: '/api/v1/manage/dynamic_secret/policies/{policyId}',
            path: {
                'policyId': policyId,
            },
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * List Egress Allowlist Hosts
     * List the hosts this organization's dynamic and rotation engines may dial
     * @returns EgressHostsResponse Hosts retrieved successfully
     * @throws ApiError
     */
    public listEgressAllowlistHosts(): CancelablePromise<EgressHostsResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/v1/manage/dynamic_secret/egress_allowlist',
            errors: {
                500: `Internal server error`,
            },
        });
    }
    /**
     * Add Egress Allowlist Host
     * Allowlist a host for dynamic and rotation dials. Requires step-up verification; metadata and loopback hosts are refused.
     * @param requestBody
     * @returns EgressHostResponse Host added successfully
     * @throws ApiError
     */
    public addEgressAllowlistHost(
        requestBody?: AddEgressHostRequest,
    ): CancelablePromise<EgressHostResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/v1/manage/dynamic_secret/egress_allowlist',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                403: `STEP_UP_REQUIRED with the step-up authorize_url, or the host is blocked`,
                422: `Validation error`,
                500: `Internal server error`,
            },
        });
    }
    /**
     * Delete Egress Allowlist Host
     * Remove a host from the organization egress allowlist
     * @param hostId
     * @returns DeleteEgressHostResponse Host removed successfully
     * @throws ApiError
     */
    public deleteEgressAllowlistHost(
        hostId: string,
    ): CancelablePromise<DeleteEgressHostResponse> {
        return this.httpRequest.request({
            method: 'DELETE',
            url: '/api/v1/manage/dynamic_secret/egress_allowlist/{hostId}',
            path: {
                'hostId': hostId,
            },
            errors: {
                500: `Internal server error`,
            },
        });
    }
}
