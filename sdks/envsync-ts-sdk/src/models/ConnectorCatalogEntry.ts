/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type ConnectorCatalogEntry = {
    id: string;
    name: string;
    kind: ConnectorCatalogEntry.kind;
    category: string;
    host: string | null;
    endpoint: string | null;
    mcp_transport: ConnectorCatalogEntry.mcp_transport;
    auth_scheme: ConnectorCatalogEntry.auth_scheme;
    header_name: string | null;
    header_prefix: string | null;
    query_param: string | null;
    env_name: string | null;
    static_headers: Record<string, string>;
    secret_headers: Array<{
        name: string;
        prefix: string;
    }>;
    user_fields: Array<{
        id: string;
        label: string;
        required: boolean;
        placeholder?: string;
    }>;
    logo_url: string | null;
    tags: Array<string>;
    oauth_requires_client: boolean;
};
export namespace ConnectorCatalogEntry {
    export enum kind {
        API = 'api',
        MCP = 'mcp',
    }
    export enum mcp_transport {
        STREAMABLE_HTTP = 'streamable-http',
        SSE = 'sse',
    }
    export enum auth_scheme {
        BEARER = 'bearer',
        HEADER = 'header',
        QUERY = 'query',
        NONE = 'none',
        OAUTH = 'oauth',
    }
}

