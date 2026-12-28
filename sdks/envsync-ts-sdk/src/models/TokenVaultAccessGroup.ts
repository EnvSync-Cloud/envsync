/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { AccessGroupIntegration } from './AccessGroupIntegration';
export type TokenVaultAccessGroup = {
    id: string;
    name: string;
    step_up_required: boolean;
    app_id: string | null;
    env_type_id: string | null;
    integrations: Array<AccessGroupIntegration>;
};

