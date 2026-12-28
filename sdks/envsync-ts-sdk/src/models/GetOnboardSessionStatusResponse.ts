/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type GetOnboardSessionStatusResponse = {
    status: GetOnboardSessionStatusResponse.status;
    user_code: string;
    expires_in: number;
    org_id: string | null;
    org_name: string | null;
    email: string | null;
};
export namespace GetOnboardSessionStatusResponse {
    export enum status {
        PENDING_EMAIL = 'pending_email',
        PENDING_ORG = 'pending_org',
        PENDING_WEB_SESSION = 'pending_web_session',
        PENDING_CLI = 'pending_cli',
        COMPLETED = 'completed',
        EXPIRED = 'expired',
        DENIED = 'denied',
    }
}

