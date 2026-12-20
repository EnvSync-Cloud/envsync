import { useMutation, useQuery } from "@tanstack/react-query";

import { API_KEYS } from "@/constants";

import { apiRequest, type MutationOptions } from "./base";

export type MachineIdentity = {
  id: string;
  name: string;
  kind: "agent" | "ci";
  client_id: string;
  device_key_hint: string;
  credential?: "token" | "dpop";
  access_name?: string;
  token_expires_at: string;
  token_lifetime_seconds: number;
  status: "active" | "revoked";
  revoked_at: string | null;
  revoked_by: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
};

export type RevealedMachineIdentity = {
  identity: MachineIdentity;
  token: string;
  client_id: string;
  expires_at: string;
};

export type MachineIdentityPolicy = {
  id: string;
  identity_id: string;
  project_id: string;
  env_id: string;
  path_prefix: string;
  action: "read" | "inject";
  created_by: string;
  created_at: string;
  updated_at: string;
};

export type MachineAuditEntry = {
  id: string;
  identity_id: string | null;
  client_id: string;
  project_id: string;
  env_id: string;
  path: string;
  action: string;
  decision: "allow" | "deny";
  reason: string;
  created_at: string;
};

export type CreateMachineIdentityInput = {
  name: string;
  kind: "agent" | "ci";
  device_key: string;
  lifetime_seconds?: number;
};

export type BeginMachineVaultStepUpResult = {
  authorize_url: string;
  state: string;
  return_path: string;
};

export type UpsertPolicyInput = {
  identityId: string;
  project_id: string;
  env_id: string;
  path_prefix: string;
  action: "read" | "inject";
};

const useMachineIdentities = ({ enabled = true }: { enabled?: boolean } = {}) => {
  return useQuery({
    queryKey: [API_KEYS.MACHINE_IDENTITIES],
    queryFn: () =>
      apiRequest<{ identities: MachineIdentity[] }>("/api/machine_vault/identities").then(
        (body) => body.identities,
      ),
    enabled,
    retry: 1,
  });
};

const useMachineIdentityAudit = (
  filters: { identity_id?: string; action?: string; decision?: string } = {},
  { enabled = true }: { enabled?: boolean } = {},
) => {
  const params = new URLSearchParams();
  if (filters.identity_id) params.set("identity_id", filters.identity_id);
  if (filters.action) params.set("action", filters.action);
  if (filters.decision) params.set("decision", filters.decision);
  const query = params.toString();
  return useQuery({
    queryKey: [API_KEYS.MACHINE_IDENTITY_AUDIT, query],
    queryFn: () =>
      apiRequest<{ entries: MachineAuditEntry[] }>(`/api/machine_vault/audit${query ? `?${query}` : ""}`).then(
        (body) => body.entries,
      ),
    enabled,
    retry: 1,
  });
};

const useMachineIdentityPolicies = (identityId: string | null, { enabled = true } = {}) => {
  return useQuery({
    queryKey: [API_KEYS.MACHINE_IDENTITY_POLICIES, identityId],
    queryFn: () =>
      apiRequest<{ policies: MachineIdentityPolicy[] }>(
        `/api/machine_vault/identities/${identityId}/policies`,
      ).then((body) => body.policies),
    enabled: enabled && Boolean(identityId),
    retry: 1,
  });
};

const useBeginMachineVaultStepUp = ({
  before,
  onSuccess,
  onError,
}: MutationOptions<BeginMachineVaultStepUpResult, { return_path?: string }> = {}) => {
  return useMutation({
    mutationFn: async (input: { return_path?: string }) => {
      before?.(input);
      return apiRequest<BeginMachineVaultStepUpResult>("/api/machine_vault/step-up", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    onSuccess: (data, variables) => onSuccess?.({ data, variables }),
    onError: (error, variables) => onError?.({ error, variables }),
  });
};

const useCreateMachineIdentity = ({
  before,
  onSuccess,
  onError,
}: MutationOptions<RevealedMachineIdentity, CreateMachineIdentityInput> = {}) => {
  return useMutation({
    gcTime: 0,
    mutationFn: async (input: CreateMachineIdentityInput) => {
      before?.(input);
      return apiRequest<RevealedMachineIdentity>("/api/machine_vault/identities", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    onSuccess: (data, variables) => onSuccess?.({ data, variables }),
    onError: (error, variables) => onError?.({ error, variables }),
  });
};

const useRotateMachineIdentity = ({
  before,
  onSuccess,
  onError,
}: MutationOptions<RevealedMachineIdentity, string> = {}) => {
  return useMutation({
    gcTime: 0,
    mutationFn: async (identityId: string) => {
      before?.(identityId);
      return apiRequest<RevealedMachineIdentity>(`/api/machine_vault/identities/${identityId}/rotate`, {
        method: "POST",
      });
    },
    onSuccess: (data, variables) => onSuccess?.({ data, variables }),
    onError: (error, variables) => onError?.({ error, variables }),
  });
};

const useRevokeMachineIdentity = ({
  before,
  onSuccess,
  onError,
}: MutationOptions<{ identity: MachineIdentity }, string> = {}) => {
  return useMutation({
    mutationFn: async (identityId: string) => {
      before?.(identityId);
      return apiRequest<{ identity: MachineIdentity }>(
        `/api/machine_vault/identities/${identityId}/revoke`,
        { method: "POST" },
      );
    },
    onSuccess: (data, variables) => onSuccess?.({ data, variables }),
    onError: (error, variables) => onError?.({ error, variables }),
  });
};

const useUpsertMachinePolicy = ({
  before,
  onSuccess,
  onError,
}: MutationOptions<{ policy: MachineIdentityPolicy }, UpsertPolicyInput> = {}) => {
  return useMutation({
    mutationFn: async (input: UpsertPolicyInput) => {
      before?.(input);
      const { identityId, ...body } = input;
      return apiRequest<{ policy: MachineIdentityPolicy }>(
        `/api/machine_vault/identities/${identityId}/policies`,
        { method: "PUT", body: JSON.stringify(body) },
      );
    },
    onSuccess: (data, variables) => onSuccess?.({ data, variables }),
    onError: (error, variables) => onError?.({ error, variables }),
  });
};

const useDeleteMachinePolicy = ({
  before,
  onSuccess,
  onError,
}: MutationOptions<unknown, { identityId: string; policyId: string } > = {}) => {
  return useMutation({
    mutationFn: async ({ identityId, policyId }: { identityId: string; policyId: string }) => {
      before?.({ identityId, policyId });
      return apiRequest(`/api/machine_vault/identities/${identityId}/policies/${policyId}`, {
        method: "DELETE",
      });
    },
    onSuccess: (data, variables) => onSuccess?.({ data, variables }),
    onError: (error, variables) => onError?.({ error, variables }),
  });
};

export const agentVault = {
  beginMachineVaultStepUp: useBeginMachineVaultStepUp,
  machineIdentities: useMachineIdentities,
  machineIdentityAudit: useMachineIdentityAudit,
  machineIdentityPolicies: useMachineIdentityPolicies,
  createMachineIdentity: useCreateMachineIdentity,
  rotateMachineIdentity: useRotateMachineIdentity,
  revokeMachineIdentity: useRevokeMachineIdentity,
  upsertMachinePolicy: useUpsertMachinePolicy,
  deleteMachinePolicy: useDeleteMachinePolicy,
};
