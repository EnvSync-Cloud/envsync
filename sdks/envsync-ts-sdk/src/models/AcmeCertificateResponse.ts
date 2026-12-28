/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type AcmeCertificateResponse = {
    id: string;
    order_id: string;
    account_id: string;
    identifiers: Array<{
        type: string;
        value: string;
    }>;
    serial_hex: string | null;
    status: string;
    revoked_at: string | null;
    revocation_reason: number | null;
    revoked_by: string | null;
    not_after: string | null;
    created_at: string;
};

