import { apiRequest } from "./base";
import {
  authorizeTokenVaultRequest as authorizeTokenVaultRequestWith,
  listTokenVaultRequests as listTokenVaultRequestsWith,
  saveTokenVaultEnabled as saveTokenVaultEnabledWith,
  type TokenVaultSettings,
} from "@/lib/token-vault-client";

export {
  TOKEN_VAULT_STUB,
  authorizeTokenVaultRequestInit,
  isTokenVaultEnabled,
  normalizeTokenVaultRequest,
  tokenVaultEnabledPutBody,
  type TokenVaultRequestFn,
  type TokenVaultRequestItem,
  type TokenVaultSettings,
} from "@/lib/token-vault-client";

export function getTokenVaultSettings() {
  return apiRequest<TokenVaultSettings>("/api/token_vault/settings");
}

export function saveTokenVaultEnabled(enabled: boolean) {
  return saveTokenVaultEnabledWith(enabled, apiRequest);
}

export function listTokenVaultRequests() {
  return listTokenVaultRequestsWith(apiRequest);
}

export function authorizeTokenVaultRequest(reference: string) {
  return authorizeTokenVaultRequestWith(reference, apiRequest);
}
