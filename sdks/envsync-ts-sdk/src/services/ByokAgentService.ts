/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { CancelablePromise } from '../core/CancelablePromise';
import type { BaseHttpRequest } from '../core/BaseHttpRequest';
export class ByokAgentService {
    constructor(public readonly httpRequest: BaseHttpRequest) {}
    /**
     * Probe the member agent workspace
     * Check the selected BYOK gateway. Responses carry key_hint only. The provider key is never returned.
     * @returns void
     * @throws ApiError
     */
    public probeByokAgent(): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/agent/probe',
        });
    }
    /**
     * Agent workspace context
     * List gateway hints and projects for the member workspace. No key material.
     * @returns void
     * @throws ApiError
     */
    public getByokAgentContext(): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/agent/context',
        });
    }
    /**
     * List agent conversations
     * Conversations for the signed-in member. Each row stores a gateway id, never a provider key.
     * @returns void
     * @throws ApiError
     */
    public listByokConversations(): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/agent/conversations',
        });
    }
    /**
     * Create an agent conversation
     * Store a conversation against one gateway. One gateway is selected automatically.
     * @returns void
     * @throws ApiError
     */
    public createByokConversation(): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/agent/conversations',
        });
    }
    /**
     * Get an agent conversation
     * Messages for the signed-in member. Another member receives 404. No key material.
     * @param id
     * @returns void
     * @throws ApiError
     */
    public getByokConversation(
        id: string,
    ): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'GET',
            url: '/api/ai/agent/conversations/{id}',
            path: {
                'id': id,
            },
        });
    }
    /**
     * Pin a project on an agent conversation
     * Stores project_id for the signed-in member. Another member receives 404. The body is the project id only.
     * @param id
     * @returns void
     * @throws ApiError
     */
    public pinByokConversationProject(
        id: string,
    ): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'PATCH',
            url: '/api/ai/agent/conversations/{id}',
            path: {
                'id': id,
            },
        });
    }
    /**
     * Stream an agent reply
     * The member must own the conversation. The response is an SSE stream of token events, read-only project tool events, and a final done event. The provider key is attached server-side and is never written to a frame.
     * @param id
     * @returns void
     * @throws ApiError
     */
    public streamByokMessage(
        id: string,
    ): CancelablePromise<void> {
        return this.httpRequest.request({
            method: 'POST',
            url: '/api/ai/agent/conversations/{id}/messages',
            path: {
                'id': id,
            },
        });
    }
}
