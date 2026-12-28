/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type AccountSecurityResponse = {
    first_name: string;
    last_name: string;
    email: string;
    has_password: boolean;
    mfa_enabled: boolean;
    sign_in_methods: Array<{
        id: string;
        name: string;
        linked: boolean;
    }>;
};

