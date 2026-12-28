/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type InjectTokenVaultAccessRequest = {
    host: string;
    path?: string;
    query?: Record<string, string>;
    /**
     * Optional machine-identity project claim. Ignored for human callers.
     */
    project_id?: string;
    /**
     * Optional machine-identity environment claim. Ignored for human callers.
     */
    env_id?: string;
};

