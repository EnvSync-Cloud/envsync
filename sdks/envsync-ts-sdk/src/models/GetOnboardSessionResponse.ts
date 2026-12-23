/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type GetOnboardSessionResponse = {
    status: string;
    user_code: string;
    expires_in: number;
    interval: number;
    org_id?: string | null;
    org_name: string | null;
    email?: string | null;
    mcp: {
        url: string;
        transport: string;
        auth: GetOnboardSessionResponse.auth;
    };
};
export namespace GetOnboardSessionResponse {
    export enum auth {
        PENDING_OAUTH = 'pending_oauth',
        OAUTH_BROWSER = 'oauth_browser',
    }
}

