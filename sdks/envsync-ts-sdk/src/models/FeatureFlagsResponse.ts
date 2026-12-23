/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { FeatureFlagEvaluation } from './FeatureFlagEvaluation';
export type FeatureFlagsResponse = {
    flags: Record<string, FeatureFlagEvaluation>;
    degraded: boolean;
    evaluated_for: {
        org_id: string;
        user_id: string;
    };
};

