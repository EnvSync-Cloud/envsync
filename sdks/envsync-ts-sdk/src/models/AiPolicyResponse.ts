/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type AiPolicyResponse = {
    id: string;
    org_id: string;
    gateway_id: string;
    name: string;
    description: string | null;
    enabled: boolean;
    source_scope: AiPolicyResponse.source_scope;
    source_ids: Array<string>;
    allowed_models: Array<string>;
    group_budget_limit: string | null;
    individual_budget_limit: string | null;
    budget_reset_days: number;
    group_token_limit: number | null;
    individual_token_limit: number | null;
    token_reset_days: number;
    pii_redaction_enabled: boolean;
    pii_redaction_mode: AiPolicyResponse.pii_redaction_mode;
    prompt_capture_enabled: boolean;
    prompt_capture_retention_days: number;
    created_by: string;
    created_at: string;
    updated_at: string;
};
export namespace AiPolicyResponse {
    export enum source_scope {
        ALL = 'all',
        ROLES = 'roles',
        AGENTS = 'agents',
    }
    export enum pii_redaction_mode {
        REDACT = 'redact',
        BLOCK = 'block',
    }
}

