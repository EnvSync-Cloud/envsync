/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type CreateOnboardSessionRequest = {
    email?: string;
    client?: CreateOnboardSessionRequest.client;
    device_label?: string;
};
export namespace CreateOnboardSessionRequest {
    export enum client {
        CLI = 'cli',
    }
}

