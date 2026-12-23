/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type MachineIdentityPolicyRequest = {
    project_id: string;
    /**
     * Environment id or '*' for any.
     */
    env_id?: string;
    /**
     * Path prefix; matched on segment boundaries only.
     */
    path_prefix?: string;
    action: MachineIdentityPolicyRequest.action;
};
export namespace MachineIdentityPolicyRequest {
    export enum action {
        READ = 'read',
        INJECT = 'inject',
    }
}

