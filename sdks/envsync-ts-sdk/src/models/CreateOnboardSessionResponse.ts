/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type CreateOnboardSessionResponse = {
    session_id: string;
    poll_secret: string;
    user_code: string;
    browser_url: string;
    poll_url: string;
    status_url: string;
    expires_in: number;
    interval: number;
    cli_login: {
        device_code: string;
        user_code: string;
        verification_uri_complete: string;
        expires_in: number;
        interval: number;
        client_id: string;
        token_url: string;
    };
};

