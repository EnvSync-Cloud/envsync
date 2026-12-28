/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type CreateAiPolicyRequest = {
    gateway_id: string;
    name: string;
    description?: string | null;
    enabled?: boolean;
    source_scope?: CreateAiPolicyRequest.source_scope;
    source_ids?: Array<string>;
    allowed_models?: Array<string>;
    group_budget_limit?: (number | string | null);
    individual_budget_limit?: (number | string | null);
    budget_reset_days?: (number | string);
    group_token_limit?: (number | string | null);
    individual_token_limit?: (number | string | null);
    token_reset_days?: (number | string);
    pii_redaction_enabled?: boolean;
    pii_redaction_mode?: CreateAiPolicyRequest.pii_redaction_mode;
    prompt_capture_enabled?: boolean;
    prompt_capture_retention_days?: (number | string);
};
export namespace CreateAiPolicyRequest {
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

