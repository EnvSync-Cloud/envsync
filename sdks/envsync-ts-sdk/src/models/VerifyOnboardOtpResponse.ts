/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type VerifyOnboardOtpResponse = {
    status: string;
    account: VerifyOnboardOtpResponse.account;
    user_code: string;
    complete_url: string | null;
};
export namespace VerifyOnboardOtpResponse {
    export enum account {
        NEW = 'new',
        EXISTING = 'existing',
    }
}

