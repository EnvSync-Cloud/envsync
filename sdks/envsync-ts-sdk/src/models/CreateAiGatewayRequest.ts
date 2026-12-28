/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type CreateAiGatewayRequest = {
    name: string;
    provider: string;
    base_url?: string | null;
    auth_group?: string | null;
    step_up_required?: boolean;
    app_id?: string | null;
    allowed_models: Array<string>;
    provider_key: string;
    /**
     * Required at runtime. A missing cap is rejected with 422.
     */
    daily_spend_cap?: (number | string | null);
    prices?: Array<{
        model: string;
        input_per_million: number;
        output_per_million: number;
    }>;
    is_default?: boolean;
};

