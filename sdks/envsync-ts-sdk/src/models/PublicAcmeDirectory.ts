/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type PublicAcmeDirectory = {
    newNonce: string;
    newAccount: string;
    newOrder: string;
    revokeCert: string;
    meta: {
        website: string;
        caaIdentities: Array<string>;
        externalAccountRequired: boolean;
        envsyncInternalNamesSkipChallenges?: boolean;
        envsyncInternalNamesSkipChallengesNote?: string;
    };
};

