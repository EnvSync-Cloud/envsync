/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type AccessGroupIntegration = {
    id: string;
    name: string;
    kind: AccessGroupIntegration.kind;
    host: string;
    header_name: string | null;
    header_prefix: string | null;
    query_param: string | null;
    env_name: string | null;
    path_prefix: string | null;
    mcp_url?: string | null;
    mcp_transport?: AccessGroupIntegration.mcp_transport;
    catalog_id?: string | null;
    catalog_version?: string | null;
    logo_url?: string | null;
    status: string;
    credential_hint?: string | null;
};
export namespace AccessGroupIntegration {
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

