/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class AiGatewayService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Create AI Gateway
     * Create an org-defined AI gateway. The provider key is sealed in miniKMS and never returned.
     * @returns void
     * @throws ApiError
     */
    public createAiGateway(): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/gateways',
        });
    }
    /**
     * List AI Gateways
     * List the organization's AI gateways (no key material in any response).
     * @returns void
     * @throws ApiError
     */
    public listAiGateways(): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/gateways',
        });
    }
    /**
     * List AI Providers
     * Provider catalog with default base URLs for the gateway create flow.
     * @returns void
     * @throws ApiError
     */
    public listAiProviders(): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/gateways/providers',
        });
    }
    /**
     * List allowlisted gateway hosts
     * Hosts an admin allowlisted with Atrium step-up for self-hosted base URLs.
     * @returns void
     * @throws ApiError
     */
    public listAiGatewayAllowlist(): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/gateways/allowlist',
        });
    }
    /**
     * Allowlist a gateway host
     * Allowlist a private or self-hosted base-URL host. Requires Atrium step-up; there is no local step-up grant.
     * @returns void
     * @throws ApiError
     */
    public allowlistAiGatewayHost(): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/gateways/allowlist',
        });
    }
    /**
     * Get AI Gateway
     * Retrieve one AI gateway (no key material in the response).
     * @param id
     * @returns void
     * @throws ApiError
     */
    public getAiGateway(
        id: string,
    ): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/gateways/{id}',
            path: {
                'id': id,
            },
        });
    }
    /**
     * Update AI Gateway
     * Update an AI gateway. A provider_key rotates the sealed key.
     * @param id
     * @returns void
     * @throws ApiError
     */
    public updateAiGateway(
        id: string,
    ): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/ai/gateways/{id}',
            path: {
                'id': id,
            },
        });
    }
    /**
     * Delete AI Gateway
     * Delete an AI gateway and its price table.
     * @param id
     * @returns void
     * @throws ApiError
     */
    public deleteAiGateway(
        id: string,
    ): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'DELETE',
            url: '/api/ai/gateways/{id}',
            path: {
                'id': id,
            },
        });
    }
    /**
     * AI usage report
     * Usage totals and grouped report per model, identity, project or day. Metadata only.
     * @returns void
     * @throws ApiError
     */
    public getAiUsage(): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/usage',
        });
    }
    /**
     * AI usage records
     * Raw usage rows (metadata only; no prompt or response content exists).
     * @returns void
     * @throws ApiError
     */
    public listAiUsageRecords(): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/usage/records',
        });
    }
    /**
     * Chat completions through an AI gateway
     * EnvSync attaches the sealed provider key and forwards the call. The caller never receives the key. Non-streaming only.
     * @returns void
     * @throws ApiError
     */
    public aiChatCompletions(): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/v1/chat/completions',
        });
    }
    /**
     * Chat completions alias
     * Alias of /v1/chat/completions.
     * @returns void
     * @throws ApiError
     */
    public aiChatCompletionsAlias(): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/chat/completions',
        });
    }
}
