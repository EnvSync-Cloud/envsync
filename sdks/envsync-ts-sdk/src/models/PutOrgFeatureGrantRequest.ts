/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type PutOrgFeatureGrantRequest = {
    plan?: PutOrgFeatureGrantRequest.plan;
    features?: Array<string>;
    overlay_features?: Array<string>;
    limits?: {
        max_projects?: number | null;
        max_members?: number | null;
        max_api_keys?: number | null;
        max_webhooks?: number | null;
        audit_retention_days?: number | null;
        max_orgs?: number | null;
    };
    controls?: {
        agentic_vault?: boolean;
        agent_chat?: boolean;
        mcp_server?: boolean;
        project_integrations?: boolean;
    };
    source?: PutOrgFeatureGrantRequest.source;
    updated_by?: string;
};
export namespace PutOrgFeatureGrantRequest {
    export enum plan {
        DEVELOPER = 'developer',
        PLUS = 'plus',
        ENTERPRISE = 'enterprise',
    }
    export enum source {
        BILLING = 'billing',
        SUPPORT = 'support',
        SEED = 'seed',
    }
}

