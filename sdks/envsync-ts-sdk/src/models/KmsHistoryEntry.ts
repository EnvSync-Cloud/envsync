/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { KmsHistoryFieldChange } from './KmsHistoryFieldChange';
export type KmsHistoryEntry = {
    id: string;
    revision: number;
    actor: string | null;
    time: string;
    field_changes: Array<KmsHistoryFieldChange>;
    restores_value: boolean;
};

