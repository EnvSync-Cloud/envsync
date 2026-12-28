/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type AiGatewayResponse = {
    id: string;
    org_id: string;
    app_id: string | null;
    name: string;
    provider: string;
    base_url: string | null;
    auth_group: string | null;
    step_up_required: boolean;
    allowed_models: Array<string>;
    key_hint: string | null;
    daily_spend_cap: string | null;
    is_default: boolean;
    prices: Array<{
        model: string;
        input_per_million: string;
        output_per_million: string;
    }>;
    created_by: string;
    created_at: string;
    updated_at: string;
};

