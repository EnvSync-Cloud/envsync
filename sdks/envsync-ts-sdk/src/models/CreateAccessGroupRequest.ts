/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type CreateAccessGroupRequest = {
    name: string;
    step_up_required?: boolean;
    /**
     * Optional same-org project id.
     */
    app_id?: (string | null);
    /**
     * Optional environment id. Requires app_id.
     */
    env_type_id?: (string | null);
};

