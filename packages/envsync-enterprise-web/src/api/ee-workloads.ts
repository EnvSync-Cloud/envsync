import type {
  AddEgressHostRequest,
  CreateDynamicSecretEngineRequest,
  CreateDynamicSecretLeaseRequest,
  CreateLogForwardingRequest,
  CreateOidcProviderRequest,
  CreateRotationPolicyRequest,
  CreateVaultPolicyRequest,
  LogForwardingResponse,
  UpdateDynamicSecretEngineRequest,
  UpdateOidcProviderRequest,
  UpdateRotationPolicyRequest,
  VaultPolicyResponse,
} from "@envsync-cloud/envsync-ts-sdk";

import { getEnterpriseSDK } from "./client";
import { useEnterpriseMutation, useEnterpriseQuery } from "./query";

const oidcKey = ["enterprise", "oidc-providers"] as const;
const logForwardingKey = ["enterprise", "log-forwarding"] as const;
const dynamicEnginesKey = ["enterprise", "dynamic-secret-engines"] as const;
const rotationKey = ["enterprise", "rotation-policies"] as const;
const leaseKey = (engineId?: string) => ["enterprise", "dynamic-secret-leases", engineId] as const;
const egressKey = ["enterprise", "egress-allowlist"] as const;
const vaultPolicyKey = ["enterprise", "vault-access-policies"] as const;
const acmeEabKey = ["enterprise", "acme-eab"] as const;
const acmeCertKey = ["enterprise", "acme-certificates"] as const;

export type AcmeEabCreated = { id: string; kid: string; hmac_key: string };
export type AcmeEabListed = {
  id: string;
  kid: string;
  created_by: string | null;
  created_at: string;
};
export type AcmeIssuedCertificate = {
  id: string;
  order_id: string;
  account_id: string;
  identifiers: Array<{ type: string; value: string }>;
  serial_hex: string | null;
  status: string;
  revoked_at: string | null;
  revocation_reason: number | null;
  revoked_by: string | null;
  not_after: string | null;
  created_at: string;
};

export type UpdateVaultAccessPolicyInput = {
  policyId: string;
  subject?: string;
  action?: CreateVaultPolicyRequest.action;
  resource?: string;
  effect?: CreateVaultPolicyRequest.effect;
};

export function useOidcProviders() {
  return useEnterpriseQuery(oidcKey, () => getEnterpriseSDK().oidcProviders.getAllOidcProviders());
}

export function useCreateOidcProvider() {
  return useEnterpriseMutation(
    (payload: CreateOidcProviderRequest) => getEnterpriseSDK().oidcProviders.createOidcProvider(payload),
    oidcKey,
  );
}

export function useUpdateOidcProvider() {
  return useEnterpriseMutation(
    ({ id, ...body }: { id: string } & UpdateOidcProviderRequest) =>
      getEnterpriseSDK().oidcProviders.updateOidcProvider(id, body),
    oidcKey,
  );
}

export function useDeleteOidcProvider() {
  return useEnterpriseMutation(
    (id: string) => getEnterpriseSDK().oidcProviders.deleteOidcProvider(id),
    oidcKey,
  );
}

export function useRotationPolicies() {
  return useEnterpriseQuery(rotationKey, () => getEnterpriseSDK().rotation.getRotationPolicies());
}

export function useCreateRotationPolicy() {
  return useEnterpriseMutation(
    (payload: CreateRotationPolicyRequest) => getEnterpriseSDK().rotation.createRotationPolicy(payload),
    rotationKey,
  );
}

export function useUpdateRotationPolicy() {
  return useEnterpriseMutation(
    ({ id, ...body }: { id: string } & UpdateRotationPolicyRequest) =>
      getEnterpriseSDK().rotation.updateRotationPolicy(id, body),
    rotationKey,
  );
}

export function useDeleteRotationPolicy() {
  return useEnterpriseMutation(
    (id: string) => getEnterpriseSDK().rotation.deleteRotationPolicy(id),
    rotationKey,
  );
}

export function useTriggerRotation() {
  return useEnterpriseMutation(
    (id: string) => getEnterpriseSDK().rotation.triggerRotation(id),
    rotationKey,
  );
}

export function useDynamicSecretEngines() {
  return useEnterpriseQuery(dynamicEnginesKey, () =>
    getEnterpriseSDK().dynamicSecrets.getAllDynamicSecretEngines(),
  );
}

export function useCreateDynamicSecretEngine() {
  return useEnterpriseMutation(
    (payload: CreateDynamicSecretEngineRequest) =>
      getEnterpriseSDK().dynamicSecrets.createDynamicSecretEngine(payload),
    dynamicEnginesKey,
  );
}

export function useUpdateDynamicSecretEngine() {
  return useEnterpriseMutation(
    ({ id, ...body }: { id: string } & UpdateDynamicSecretEngineRequest) =>
      getEnterpriseSDK().dynamicSecrets.updateDynamicSecretEngine(id, body),
    dynamicEnginesKey,
  );
}

export function useDeleteDynamicSecretEngine() {
  return useEnterpriseMutation(
    (id: string) => getEnterpriseSDK().dynamicSecrets.deleteDynamicSecretEngine(id),
    dynamicEnginesKey,
  );
}

export function useDynamicSecretLeases(engineId?: string) {
  return useEnterpriseQuery(
    leaseKey(engineId),
    () => getEnterpriseSDK().dynamicSecrets.getDynamicSecretLeases(engineId!),
    Boolean(engineId),
  );
}

export function useCreateDynamicSecretLease() {
  return useEnterpriseMutation(
    ({ engineId, ...body }: { engineId: string } & CreateDynamicSecretLeaseRequest) =>
      getEnterpriseSDK().dynamicSecrets.createDynamicSecretLease(engineId, body),
    (variables) => leaseKey(variables.engineId),
  );
}

export function useRevokeDynamicSecretLease() {
  return useEnterpriseMutation(
    (payload: { engineId: string; leaseId: string }) =>
      getEnterpriseSDK().dynamicSecrets.revokeDynamicSecretLease(payload.leaseId),
    (variables) => leaseKey(variables.engineId),
  );
}

export function useLogForwardingConfigs() {
  return useEnterpriseQuery(logForwardingKey, () =>
    getEnterpriseSDK().logForwarding.getLogForwardingConfigs(),
  );
}

export function useCreateLogForwardingConfig() {
  return useEnterpriseMutation(
    (payload: CreateLogForwardingRequest) =>
      getEnterpriseSDK().logForwarding.createLogForwardingConfig(payload),
    logForwardingKey,
  );
}

export function useDeleteLogForwardingConfig() {
  return useEnterpriseMutation(
    (id: string) => getEnterpriseSDK().logForwarding.deleteLogForwardingConfig(id),
    logForwardingKey,
  );
}

export function useUpdateLogForwardingConfig() {
  return useEnterpriseMutation(
    ({ id, ...body }: { id: string; name?: string; enabled?: boolean }) =>
      getEnterpriseSDK().request.request<LogForwardingResponse>({
        method: "PATCH",
        url: "/api/v1/manage/log_forwarding/{id}",
        path: { id },
        body,
        mediaType: "application/json",
      }),
    logForwardingKey,
  );
}

export function useTestLogForwardingConfig() {
  return useEnterpriseMutation(
    (id: string) =>
      getEnterpriseSDK().request.request<{ ok: boolean; error?: string }>({
        method: "POST",
        url: "/api/v1/manage/log_forwarding/{id}/test",
        path: { id },
      }),
    logForwardingKey,
  );
}

export function useEgressAllowlist() {
  return useEnterpriseQuery(egressKey, () =>
    getEnterpriseSDK().dynamicSecrets.listEgressAllowlistHosts(),
  );
}

export function useAddEgressHost() {
  return useEnterpriseMutation(
    (payload: AddEgressHostRequest) => getEnterpriseSDK().dynamicSecrets.addEgressAllowlistHost(payload),
    egressKey,
  );
}

export function useRemoveEgressHost() {
  return useEnterpriseMutation(
    (id: string) => getEnterpriseSDK().dynamicSecrets.deleteEgressAllowlistHost(id),
    egressKey,
  );
}

export function useVaultAccessPolicies() {
  return useEnterpriseQuery(vaultPolicyKey, () =>
    getEnterpriseSDK().dynamicSecrets.listVaultAccessPolicies(),
  );
}

export function useCreateVaultAccessPolicy() {
  return useEnterpriseMutation(
    (payload: CreateVaultPolicyRequest) =>
      getEnterpriseSDK().dynamicSecrets.createVaultAccessPolicy(payload),
    vaultPolicyKey,
  );
}

export function useUpdateVaultAccessPolicy() {
  return useEnterpriseMutation(
    ({ policyId, ...body }: UpdateVaultAccessPolicyInput) =>
      getEnterpriseSDK().request.request<VaultPolicyResponse>({
        method: "PATCH",
        url: "/api/v1/manage/dynamic_secret/policies/{policyId}",
        path: { policyId },
        body,
        mediaType: "application/json",
      }),
    vaultPolicyKey,
  );
}

export function useDeleteVaultAccessPolicy() {
  return useEnterpriseMutation(
    (id: string) => getEnterpriseSDK().dynamicSecrets.deleteVaultAccessPolicy(id),
    vaultPolicyKey,
  );
}

export function useAcmeEabKeys() {
  return useEnterpriseQuery(acmeEabKey, () =>
    getEnterpriseSDK().acme.listAcmeEab() as Promise<AcmeEabListed[]>,
  );
}

export function useCreateAcmeEab() {
  return useEnterpriseMutation(
    (_: void) => getEnterpriseSDK().acme.createAcmeEab() as Promise<AcmeEabCreated>,
    acmeEabKey,
  );
}

export function useAcmeCertificates() {
  return useEnterpriseQuery(acmeCertKey, () =>
    getEnterpriseSDK().acme.listAcmeCertificates() as Promise<AcmeIssuedCertificate[]>,
  );
}

export function useRevokeAcmeCertificate() {
  return useEnterpriseMutation(
    ({ id, reason }: { id: string; reason?: number }) =>
      getEnterpriseSDK().acme.revokeAcmeCertificate(id, { reason: reason ?? 0 }),
    acmeCertKey,
  );
}
