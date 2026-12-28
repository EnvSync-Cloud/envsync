/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type ResolveTokenVaultAccessEnvResponse = {
    env: Record<string, string>;
    mcp: Array<{
        id: string;
        name: string;
        url: string;
        transport: string;
        headers: Record<string, string>;
        query: Record<string, string>;
        injected_query_keys: Array<string>;
    }>;
};

