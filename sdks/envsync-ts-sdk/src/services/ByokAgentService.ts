/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ByokContextResponse } from '../models/ByokContextResponse';
import type { ByokConversationDetailResponse } from '../models/ByokConversationDetailResponse';
import type { ByokConversationEnvelope } from '../models/ByokConversationEnvelope';
import type { ByokConversationsEnvelope } from '../models/ByokConversationsEnvelope';
import type { ByokCreateConversationRequest } from '../models/ByokCreateConversationRequest';
import type { ByokPinProjectRequest } from '../models/ByokPinProjectRequest';
import type { ByokProbeRequest } from '../models/ByokProbeRequest';
import type { ByokProbeResponse } from '../models/ByokProbeResponse';
import type { ByokStreamMessageRequest } from '../models/ByokStreamMessageRequest';
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class ByokAgentService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Probe the member agent workspace
     * Check the selected BYOK gateway. Responses carry key_hint only. The provider key is never returned.
     * @param requestBody
     * @returns ByokProbeResponse Probe result
     * @throws ApiError
     */
    public probeByokAgent(
        requestBody?: ByokProbeRequest,
    ): CancelablePromise<ByokProbeResponse> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/agent/probe',
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Agent workspace context
     * List gateway hints and projects for the member workspace. No key material.
     * @returns ByokContextResponse Workspace context
     * @throws ApiError
     */
    public getByokAgentContext(): CancelablePromise<ByokContextResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/agent/context',
        });
    }
    /**
     * List agent conversations
     * Conversations for the signed-in member. Each row stores a gateway id, never a provider key.
     * @returns ByokConversationsEnvelope Conversations listed
     * @throws ApiError
     */
    public listByokConversations(): CancelablePromise<ByokConversationsEnvelope> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/agent/conversations',
        });
    }
    /**
     * Create an agent conversation
     * Store a conversation against one gateway. One gateway is selected automatically.
     * @param requestBody
     * @returns ByokConversationEnvelope Conversation created
     * @throws ApiError
     */
    public createByokConversation(
        requestBody?: ByokCreateConversationRequest,
    ): CancelablePromise<ByokConversationEnvelope> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/agent/conversations',
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Get an agent conversation
     * Messages for the signed-in member. Another member receives 404. No key material.
     * @param id
     * @returns ByokConversationDetailResponse Conversation retrieved
     * @throws ApiError
     */
    public getByokConversation(
        id: string,
    ): CancelablePromise<ByokConversationDetailResponse> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/agent/conversations/{id}',
            path: {
                'id': id,
            },
            errors: {
                404: `Conversation not found`,
            },
        });
    }
    /**
     * Pin a project on an agent conversation
     * Stores project_id for the signed-in member. Another member receives 404. The body is the project id only. Inference uses the pin for read-only project tools.
     * @param id
     * @param requestBody
     * @returns ByokConversationEnvelope Project pinned
     * @throws ApiError
     */
    public pinByokConversationProject(
        id: string,
        requestBody?: ByokPinProjectRequest,
    ): CancelablePromise<ByokConversationEnvelope> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/ai/agent/conversations/{id}',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
    /**
     * Delete an agent conversation
     * Delete a conversation owned by the signed-in member. Another member receives 404. Messages cascade.
     * @param id
     * @returns void
     * @throws ApiError
     */
    public deleteByokConversation(
        id: string,
    ): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'DELETE',
            url: '/api/ai/agent/conversations/{id}',
            path: {
                'id': id,
            },
        });
    }
    /**
     * Stream an agent reply
     * The member must own the conversation. The response is an SSE stream of token events, read-only project tool events, a follow-up completion after tool results, and a final done event. Optional body.model must be in the gateway allowed_models list. The provider key is attached server-side and is never written to a frame.
     * @param id
     * @param requestBody
     * @returns ByokStreamMessageRequest SSE stream
     * @throws ApiError
     */
    public streamByokMessage(
        id: string,
        requestBody?: ByokStreamMessageRequest,
    ): CancelablePromise<ByokStreamMessageRequest> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/agent/conversations/{id}/messages',
            path: {
                'id': id,
            },
            body: requestBody,
            mediaType: 'application/json',
        });
    }
}
