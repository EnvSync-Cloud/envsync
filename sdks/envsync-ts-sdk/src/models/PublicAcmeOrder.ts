/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type PublicAcmeOrder = {
    id: string;
    status: string;
    identifiers: Array<{
        type: string;
        value: string;
    }>;
    finalize?: boolean;
    certificate?: string;
    cert_id?: string;
};

