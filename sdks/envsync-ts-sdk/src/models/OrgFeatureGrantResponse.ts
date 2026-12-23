/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type OrgFeatureGrantResponse = {
    org_id: string;
    unrestricted: boolean;
    plan?: string;
    features: Array<string>;
    overlay_features: Array<string>;
    controls: {
        agentic_vault: boolean;
        agent_chat: boolean;
        mcp_server: boolean;
        project_integrations: boolean;
    };
    limits: Record<string, (number | boolean | null)>;
    source: string | null;
    updated_by: string | null;
    created_at: string | null;
    updated_at: string | null;
};

