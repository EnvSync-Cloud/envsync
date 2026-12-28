/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type MachineAuditQuery = {
    identity_id?: string;
    action?: string;
    decision?: MachineAuditQuery.decision;
    from?: string;
    to?: string;
};
export namespace MachineAuditQuery {
    export enum decision {
        ALLOW = 'allow',
        DENY = 'deny',
    }
}

