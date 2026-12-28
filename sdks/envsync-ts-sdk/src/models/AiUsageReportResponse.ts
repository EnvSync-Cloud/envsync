/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type AiUsageReportResponse = {
    totals: {
        requests: number;
        input_tokens: number;
        output_tokens: number;
        estimated_cost: string;
        allowed: number;
        denied: number;
    };
    group_by: string;
    groups: Array<{
        requests: number;
        input_tokens: number;
        output_tokens: number;
        estimated_cost: string;
        allowed: number;
        denied: number;
        key: string;
        label: string;
    }>;
};

