/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { ProductTourStatus } from './ProductTourStatus';
import type { ProductTourStep } from './ProductTourStep';
export type ProductTourState = {
    enabled: boolean;
    status: ProductTourStatus;
    started_at: string | null;
    completed_at: string | null;
    skipped_at: string | null;
    dismissed_at: string | null;
    updated_at: string | null;
    auto_start: boolean;
    steps: Array<ProductTourStep>;
};

