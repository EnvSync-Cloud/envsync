/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { BeginMachineVaultStepUpRequest } from '../models/BeginMachineVaultStepUpRequest';
import type { BeginMachineVaultStepUpResponse } from '../models/BeginMachineVaultStepUpResponse';
import type { CompleteCliMachineVaultStepUpRequest } from '../models/CompleteCliMachineVaultStepUpRequest';
import type { CreateMachineIdentityRequest } from '../models/CreateMachineIdentityRequest';
import type { ExchangeMachineVaultStepUpRequest } from '../models/ExchangeMachineVaultStepUpRequest';
import type { MachineAuditQuery } from '../models/MachineAuditQuery';
import type { MachineIdentityPolicyRequest } from '../models/MachineIdentityPolicyRequest';
import type { MachineVaultStepUpCompleteResponse } from '../models/MachineVaultStepUpCompleteResponse';
import type { OpenBrokerSessionRequest } from '../models/OpenBrokerSessionRequest';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class AgentVaultService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Open a 15-minute broker agent
     * Binds the CLI DPoP key to one access tree for 15 minutes. No bearer secret is returned. Auth login does not call this.
     * @param requestBody
     * @returns any Agent id, name, and expiry
     * @throws ApiError
     */
    public openBrokerAgentSession(
        requestBody?: OpenBrokerSessionRequest,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/machine_vault/broker-sessions',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                401: `Pending or missing device`,
                403: `STEP_UP_REQUIRED with a CLI device-code challenge (authorize URL, device code, and token endpoint), or the caller is not the CLI`,
            },
        });
    }
    /**
     * Create a machine identity
     * Create a short-lived, device-bound machine identity for an agent or CI job. Requires step-up verification. The token is returned once and never again.
     * @param requestBody
     * @returns any Identity created; token returned exactly once
     * @throws ApiError
     */
    public createMachineIdentity(
        requestBody?: CreateMachineIdentityRequest,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/machine_vault/identities',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                403: `STEP_UP_REQUIRED with the step-up authorize_url, or role denied`,
            },
        });
    }
    /**
     * List machine identities
     * Never returns token fields.
     * @returns any Machine identities
     * @throws ApiError
     */
    public listMachineIdentities(): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/machine_vault/identities',
        });
    }
    /**
     * Get a machine identity
     * Never returns token fields.
     * @param id
     * @returns any Machine identity
     * @throws ApiError
     */
    public getMachineIdentity(
        id: string,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/machine_vault/identities/{id}',
            path: {
                'id': id,
            },
        });
    }
    /**
     * Rotate a machine identity token
     * Requires step-up verification. The new token is returned once.
     * @param id
     * @returns any New token issued
     * @throws ApiError
     */
    public rotateMachineIdentityToken(
        id: string,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/machine_vault/identities/{id}/rotate',
            path: {
                'id': id,
            },
            errors: {
                403: `STEP_UP_REQUIRED with the step-up authorize_url`,
            },
        });
    }
    /**
     * Revoke a machine identity
     * Requires step-up verification. The token fails on its next use.
     * @param id
     * @returns any Identity revoked
     * @throws ApiError
     */
    public revokeMachineIdentity(
        id: string,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/machine_vault/identities/{id}/revoke',
            path: {
                'id': id,
            },
            errors: {
                403: `STEP_UP_REQUIRED with the step-up authorize_url`,
            },
        });
    }
    /**
     * List access policies for a machine identity
     * @param id
     * @returns any Policies
     * @throws ApiError
     */
    public listMachineIdentityPolicies(
        id: string,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/machine_vault/identities/{id}/policies',
            path: {
                'id': id,
            },
        });
    }
    /**
     * Create or update an access policy
     * Deny by default: only listed project/environment/path/action tuples are allowed. Requires step-up verification.
     * @param id
     * @param requestBody
     * @returns any Policy stored
     * @throws ApiError
     */
    public upsertMachineIdentityPolicy(
        id: string,
        requestBody?: MachineIdentityPolicyRequest,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'PUT',
            url: '/api/machine_vault/identities/{id}/policies',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                403: `STEP_UP_REQUIRED with the step-up authorize_url`,
            },
        });
    }
    /**
     * Remove an access policy
     * Requires step-up verification.
     * @param id
     * @param policyId
     * @returns any Policy removed
     * @throws ApiError
     */
    public deleteMachineIdentityPolicy(
        id: string,
        policyId: string,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'DELETE',
            url: '/api/machine_vault/identities/{id}/policies/{policyId}',
            path: {
                'id': id,
                'policyId': policyId,
            },
            errors: {
                403: `STEP_UP_REQUIRED with the step-up authorize_url`,
            },
        });
    }
    /**
     * Agent Vault audit log
     * Every inject, read, denial, identity and policy change, with decision and reason. No secret values.
     * @param componentsSchemasMachineAuditQuery
     * @returns any Audit entries
     * @throws ApiError
     */
    public listMachineIdentityAudit(
        componentsSchemasMachineAuditQuery?: MachineAuditQuery,
    ): CancelablePromise<any> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/machine_vault/audit',
            query: {
                '#/components/schemas/MachineAuditQuery': componentsSchemasMachineAuditQuery,
            },
        });
    }
    /**
     * Start an Agent Vault step-up
     * Stores a single-use state for the current user and returns a step-up authorize URL. Optional JSON body may include return_path. The browser returns to the web callback, then exchanges the code.
     * @param requestBody
     * @returns BeginMachineVaultStepUpResponse Authorize URL, state, and return path
     * @throws ApiError
     */
    public beginMachineVaultStepUp(
        requestBody?: BeginMachineVaultStepUpRequest,
    ): CancelablePromise<BeginMachineVaultStepUpResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/machine_vault/step-up',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                401: `Authentication required`,
                403: `Manager role required`,
            },
        });
    }
    /**
     * Complete a CLI broker step-up
     * Checks the device-code challenge bound to this CLI DPoP key, verifies the step_up access token from that key, and records elevation for 5 minutes. A browser session cannot complete it.
     * @param requestBody
     * @returns MachineVaultStepUpCompleteResponse Elevation recorded for the CLI device
     * @throws ApiError
     */
    public completeCliMachineVaultStepUp(
        requestBody?: CompleteCliMachineVaultStepUpRequest,
    ): CancelablePromise<MachineVaultStepUpCompleteResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/machine_vault/step-up/cli',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `STEP_UP_STATE_INVALID`,
                401: `Authentication required or the token was rejected`,
                403: `Different user, device, client, or missing step_up scope`,
            },
        });
    }
    /**
     * Complete an Agent Vault step-up
     * Verifies the stored state, exchanges the authorization code for the same user, and records elevation for 5 minutes.
     * @param requestBody
     * @returns MachineVaultStepUpCompleteResponse Elevation recorded
     * @throws ApiError
     */
    public exchangeMachineVaultStepUp(
        requestBody?: ExchangeMachineVaultStepUpRequest,
    ): CancelablePromise<MachineVaultStepUpCompleteResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/machine_vault/step-up/exchange',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                400: `STEP_UP_STATE_INVALID`,
                401: `Authentication required or the code exchange failed`,
                403: `The login was for a different user, client, or scope`,
            },
        });
    }
}
