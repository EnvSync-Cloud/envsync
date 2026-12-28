/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type RotationVersionResponse = {
    version: number;
    created_at: string;
    actor: string;
    status: RotationVersionResponse.status;
};
export namespace RotationVersionResponse {
    export enum status {
        ACTIVE = 'active',
        REVOKED = 'revoked',
        EXPIRED = 'expired',
    }
}

