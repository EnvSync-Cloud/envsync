/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type SessionDevice = {
    id: string;
    label: string;
    client_id: string;
    created_at: string;
    last_used_at: string;
    current: boolean;
    approval_status?: SessionDevice.approval_status;
};
export namespace SessionDevice {
    export enum approval_status {
        ACTIVE = 'active',
        PENDING = 'pending',
    }
}

