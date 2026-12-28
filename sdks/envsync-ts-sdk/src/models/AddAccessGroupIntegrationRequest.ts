/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type AddAccessGroupIntegrationRequest = {
    catalog_id?: string;
    catalog_version?: string;
    name?: string;
    kind?: AddAccessGroupIntegrationRequest.kind;
    host?: string;
    header_name?: string;
    header_prefix?: string;
    query_param?: string;
    env_name?: string;
    path_prefix?: string;
    mcp_url?: string;
    mcp_transport?: AddAccessGroupIntegrationRequest.mcp_transport;
    static_headers?: Record<string, string>;
    secret_headers?: Array<{
        name: string;
        prefix?: string;
    }>;
    user_fields?: Record<string, string>;
    secret?: string;
    oauth_client_secret?: string;
    oauth_authorize_url?: string;
    oauth_token_url?: string;
    oauth_scopes?: string;
    oauth_client_id?: string;
    /**
     * https URL or bundled /logos/connectors/<slug>.svg path. Empty string clears a custom logo.
     */
    logo_url?: string | null;
};
export namespace AddAccessGroupIntegrationRequest {
    export enum kind {
        API_KEY = 'api_key',
        HEADER = 'header',
        OAUTH = 'oauth',
        MCP = 'mcp',
    }
    export enum mcp_transport {
        STREAMABLE_HTTP = 'streamable-http',
        SSE = 'sse',
    }
}

