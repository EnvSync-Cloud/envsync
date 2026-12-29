/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AiChatCompletionsRequest } from '../models/AiChatCompletionsRequest';
import type { AiChatCompletionsResponse } from '../models/AiChatCompletionsResponse';
import type { AiGatewayAllowlistHost } from '../models/AiGatewayAllowlistHost';
import type { AiGatewayAllowlistList } from '../models/AiGatewayAllowlistList';
import type { AiGatewayAllowlistQuery } from '../models/AiGatewayAllowlistQuery';
import type { AiGatewayAllowlistRequest } from '../models/AiGatewayAllowlistRequest';
import type { AiGatewayEnvelope } from '../models/AiGatewayEnvelope';
import type { AiGatewaysEnvelope } from '../models/AiGatewaysEnvelope';
import type { AiPoliciesResponse } from '../models/AiPoliciesResponse';
import type { AiPolicyCapturesResponse } from '../models/AiPolicyCapturesResponse';
import type { AiPolicyResponse } from '../models/AiPolicyResponse';
import type { AiProvidersResponse } from '../models/AiProvidersResponse';
import type { AiUsageQuery } from '../models/AiUsageQuery';
import type { AiUsageRecordsQuery } from '../models/AiUsageRecordsQuery';
import type { AiUsageRecordsResponse } from '../models/AiUsageRecordsResponse';
import type { AiUsageReportResponse } from '../models/AiUsageReportResponse';
import type { CreateAiGatewayRequest } from '../models/CreateAiGatewayRequest';
import type { CreateAiPolicyRequest } from '../models/CreateAiPolicyRequest';
import type { UpdateAiGatewayRequest } from '../models/UpdateAiGatewayRequest';
import type { UpdateAiPolicyRequest } from '../models/UpdateAiPolicyRequest';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class AiGatewayService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Create AI Gateway
     * Create an org-defined AI gateway. The first gateway becomes the organization default. The provider key is sealed in miniKMS and never returned.
     * @param requestBody
     * @returns AiGatewayEnvelope Gateway created
     * @throws ApiError
     */
    public createAiGateway(
        requestBody?: CreateAiGatewayRequest,
    ): CancelablePromise<AiGatewayEnvelope> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/gateways',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                401: `Authentication failed`,
                422: `Invalid gateway`,
            },
        });
    }
    /**
     * List AI Gateways
     * List the organization's AI gateways (no key material in any response).
     * @returns AiGatewaysEnvelope Gateways listed
     * @throws ApiError
     */
    public listAiGateways(): CancelablePromise<AiGatewaysEnvelope> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/gateways',
            errors: {
                401: `Authentication failed`,
            },
        });
    }
    /**
     * List AI Providers
     * Provider catalog for the gateway create flow. A non-empty base_url is the default upstream; an empty base_url means the operator must supply an https URL.
     * @returns AiProvidersResponse Provider catalog
     * @throws ApiError
     */
    public listAiProviders(): CancelablePromise<AiProvidersResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/gateways/providers',
        });
    }
    /**
     * List allowlisted gateway hosts
     * Hosts an admin allowlisted with step-up verification for self-hosted base URLs.
     * @returns AiGatewayAllowlistList Allowlisted hosts
     * @throws ApiError
     */
    public listAiGatewayAllowlist(): CancelablePromise<AiGatewayAllowlistList> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/gateways/allowlist',
        });
    }
    /**
     * Allowlist a gateway host
     * Allowlist a private or self-hosted base-URL host. Requires step-up verification; there is no local step-up grant.
     * @param requestBody
     * @returns AiGatewayAllowlistHost Host allowlisted
     * @throws ApiError
     */
    public allowlistAiGatewayHost(
        requestBody?: AiGatewayAllowlistRequest,
    ): CancelablePromise<AiGatewayAllowlistHost> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/gateways/allowlist',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                403: `Step-up required`,
            },
        });
    }
    /**
     * Remove an allowlisted gateway host
     * Remove a host from the private-base-URL allowlist.
     * @param componentsSchemasAiGatewayAllowlistQuery
     * @returns void
     * @throws ApiError
     */
    public removeAiGatewayAllowlistHost(
        componentsSchemasAiGatewayAllowlistQuery?: AiGatewayAllowlistQuery,
    ): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'DELETE',
            url: '/api/ai/gateways/allowlist',
            query: {
                '#/components/schemas/AiGatewayAllowlistQuery': componentsSchemasAiGatewayAllowlistQuery,
            },
        });
    }
    /**
     * Get AI Gateway
     * Retrieve one AI gateway (no key material in the response).
     * @param id
     * @returns AiGatewayEnvelope Gateway retrieved
     * @throws ApiError
     */
    public getAiGateway(
        id: string,
    ): CancelablePromise<AiGatewayEnvelope> {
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
     * Update an AI gateway. A provider_key rotates the sealed key. is_default: true marks this gateway as the organization default for unnamed proxy calls.
     * @param id
     * @param requestBody
     * @returns AiGatewayEnvelope Gateway updated
     * @throws ApiError
     */
    public updateAiGateway(
        id: string,
        requestBody?: UpdateAiGatewayRequest,
    ): CancelablePromise<AiGatewayEnvelope> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/ai/gateways/{id}',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Delete AI Gateway
     * Delete an AI gateway and its price table. If it was the default, the oldest remaining gateway becomes default.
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
     * Usage totals and grouped report per model, identity, project or day. Metadata only. Estimated cost is not a bill.
     * @param componentsSchemasAiUsageQuery
     * @returns AiUsageReportResponse Usage report
     * @throws ApiError
     */
    public getAiUsage(
        componentsSchemasAiUsageQuery?: AiUsageQuery,
    ): CancelablePromise<AiUsageReportResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/usage',
            query: {
                '#/components/schemas/AiUsageQuery': componentsSchemasAiUsageQuery,
            },
        });
    }
    /**
     * AI usage records
     * Raw usage rows (metadata only; no prompt or response content exists).
     * @param componentsSchemasAiUsageRecordsQuery
     * @returns AiUsageRecordsResponse Usage records
     * @throws ApiError
     */
    public listAiUsageRecords(
        componentsSchemasAiUsageRecordsQuery?: AiUsageRecordsQuery,
    ): CancelablePromise<AiUsageRecordsResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/usage/records',
            query: {
                '#/components/schemas/AiUsageRecordsQuery': componentsSchemasAiUsageRecordsQuery,
            },
        });
    }
    /**
     * Chat completions through an AI gateway
     * OpenAI-compatible chat completions. EnvSync attaches the sealed provider key and never returns it. stream: true forwards upstream SSE (text/event-stream) and records streamed usage when the provider sends it. JSON denials (policy, spend cap, allowlist, auth) stay JSON even when stream is requested. x-envsync-gateway or body.gateway selects a gateway; unnamed multi-gateway calls use the organization default.
     * @param requestBody
     * @returns AiChatCompletionsResponse Completion or SSE stream
     * @throws ApiError
     */
    public aiChatCompletions(
        requestBody?: AiChatCompletionsRequest,
    ): CancelablePromise<AiChatCompletionsResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/v1/chat/completions',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                401: `Authentication failed`,
                403: `Denied by policy`,
                422: `Gateway required`,
            },
        });
    }
    /**
     * Chat completions alias
     * Alias of /v1/chat/completions. OpenAI-compatible chat completions. EnvSync attaches the sealed provider key and never returns it. stream: true forwards upstream SSE (text/event-stream) and records streamed usage when the provider sends it. JSON denials (policy, spend cap, allowlist, auth) stay JSON even when stream is requested. x-envsync-gateway or body.gateway selects a gateway; unnamed multi-gateway calls use the organization default.
     * @param requestBody
     * @returns AiChatCompletionsResponse Completion or SSE stream
     * @throws ApiError
     */
    public aiChatCompletionsAlias(
        requestBody?: AiChatCompletionsRequest,
    ): CancelablePromise<AiChatCompletionsResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/chat/completions',
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Anthropic messages through an AI gateway
     * Anthropic Messages proxy. EnvSync attaches the sealed provider key as x-api-key and never returns it. Preserves anthropic-version, anthropic-beta, content-type, status, and SSE. JSON denials (policy, spend cap, allowlist, auth) stay JSON even when stream is requested. x-envsync-gateway or body.gateway selects a gateway.
     * @returns AiChatCompletionsResponse Message or SSE stream
     * @throws ApiError
     */
    public aiAnthropicMessages(): CancelablePromise<AiChatCompletionsResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/anthropic/v1/messages',
            errors: {
                401: `Authentication failed`,
                403: `Denied by policy`,
                404: `Gateway not found`,
                422: `Gateway required`,
            },
        });
    }
    /**
     * Anthropic count_tokens through an AI gateway
     * Anthropic Messages proxy. EnvSync attaches the sealed provider key as x-api-key and never returns it. Preserves anthropic-version, anthropic-beta, content-type, status, and SSE. JSON denials (policy, spend cap, allowlist, auth) stay JSON even when stream is requested. x-envsync-gateway or body.gateway selects a gateway.
     * @returns AiChatCompletionsResponse Token count
     * @throws ApiError
     */
    public aiAnthropicCountTokens(): CancelablePromise<AiChatCompletionsResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/anthropic/v1/messages/count_tokens',
            errors: {
                401: `Authentication failed`,
                403: `Denied by policy`,
            },
        });
    }
    /**
     * Generic model provider proxy
     * Generic model-provider proxy. Forwards the path after /api/ai/model to the gateway base URL with stored credentials (Bearer or provider-specific). Preserves query string, method, content-type, status, and SSE. x-envsync-gateway or body.gateway selects a gateway.
     * @param path
     * @returns AiChatCompletionsResponse Upstream response or SSE stream
     * @throws ApiError
     */
    public aiModelProxy(
        path: string,
    ): CancelablePromise<AiChatCompletionsResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/model/{path}',
            path: {
                'path': path,
            },
            errors: {
                401: `Authentication failed`,
                403: `Denied by policy`,
                404: `Gateway not found`,
                422: `Gateway required`,
            },
        });
    }
    /**
     * List AI gateway policies
     * List organization AI gateway policies. Optional gateway_id filter. Org-scoped.
     * @returns AiPoliciesResponse Policies listed
     * @throws ApiError
     */
    public listAiPolicies(): CancelablePromise<AiPoliciesResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/policies',
            errors: {
                401: `Authentication failed`,
            },
        });
    }
    /**
     * Create AI gateway policy
     * Create a route policy with source scope, budget/token limits, model allowlist, PII redaction, and prompt capture. Requires manage_ai_gateway.
     * @param requestBody
     * @returns AiPolicyResponse Policy created
     * @throws ApiError
     */
    public createAiPolicy(
        requestBody?: CreateAiPolicyRequest,
    ): CancelablePromise<AiPolicyResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/policies',
            body: requestBody,
            mediaType: 'application/json',
            errors: {
                422: `Invalid policy`,
            },
        });
    }
    /**
     * List prompt captures for a policy
     * Return unexpired, PII-redacted prompt captures. Requires manage_ai_gateway or audit access.
     * @param id
     * @returns AiPolicyCapturesResponse Captures listed
     * @throws ApiError
     */
    public listAiPolicyCaptures(
        id: string,
    ): CancelablePromise<AiPolicyCapturesResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/policies/{id}/captures',
            path: {
                'id': id,
            },
        });
    }
    /**
     * Update AI gateway policy
     * Update a policy or toggle enabled. Requires manage_ai_gateway. Org-scoped.
     * @param id
     * @param requestBody
     * @returns AiPolicyResponse Policy updated
     * @throws ApiError
     */
    public updateAiPolicy(
        id: string,
        requestBody?: UpdateAiPolicyRequest,
    ): CancelablePromise<AiPolicyResponse> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/ai/policies/{id}',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Delete AI gateway policy
     * Delete a policy. Requires manage_ai_gateway. Org-scoped.
     * @param id
     * @returns void
     * @throws ApiError
     */
    public deleteAiPolicy(
        id: string,
    ): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'DELETE',
            url: '/api/ai/policies/{id}',
            path: {
                'id': id,
            },
        });
    }
}
