/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type CreateDynamicSecretEngineRequest = {
    engine_type: CreateDynamicSecretEngineRequest.engine_type;
    name: string;
    config: {
        host: string;
        port?: number;
        database: string;
        superuser: {
            username: string;
            password: string;
        };
        creation_statements?: Array<string>;
        default_ttl_seconds?: number;
        max_ttl_seconds?: number;
        /**
         * Plaintext only when this is explicitly false.
         */
        ssl?: boolean;
        ca_pem?: string;
    };
    enabled?: boolean;
};
export namespace CreateDynamicSecretEngineRequest {
    export enum engine_type {
        POSTGRES = 'postgres',
        MYSQL = 'mysql',
    }
}

