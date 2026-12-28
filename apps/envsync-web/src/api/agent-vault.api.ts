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

export type AccessGroupIntegration = {
  id: string;
  name: string;
  kind: "api_key" | "header" | "oauth" | "mcp";
  host: string;
  header_name: string | null;
  header_prefix: string | null;
  query_param: string | null;
  env_name: string | null;
  path_prefix: string | null;
  mcp_url?: string | null;
  mcp_transport?: "streamable-http" | "sse" | null;
  catalog_id?: string | null;
  catalog_version?: string | null;
  logo_url?: string | null;
  status: string;
};

export type ConnectorCatalogKind = "api" | "mcp";
export type ConnectorAuthScheme = "bearer" | "header" | "query" | "none" | "oauth";

export type ConnectorCatalogEntry = {
  id: string;
  name: string;
  kind: ConnectorCatalogKind;
  category: string;
  host: string | null;
  endpoint: string | null;
  mcp_transport: "streamable-http" | "sse" | null;
  auth_scheme: ConnectorAuthScheme;
  header_name: string | null;
  header_prefix: string | null;
  query_param: string | null;
  env_name: string | null;
  static_headers: Record<string, string>;
  secret_headers: Array<{ name: string; prefix: string }>;
  user_fields: Array<{ id: string; label: string; required: boolean; placeholder?: string }>;
  logo_url?: string | null;
  tags?: string[];
  oauth_requires_client?: boolean;
};

export type ConnectorCatalog = {
  catalog_id: string;
  version: string;
  connectors: ConnectorCatalogEntry[];
};

export type AccessGroupLiveBroker = {
  id: string;
  name: string;
  access_name: string | null;
  device_key_hint: string | null;
  token_expires_at: string;
  status: string;
  credential: string;
};

export type AccessGroup = {
  id: string;
  name: string;
  step_up_required: boolean;
  app_id: string | null;
  env_type_id: string | null;
  integrations: AccessGroupIntegration[];
  live_broker_count?: number;
  live_brokers?: AccessGroupLiveBroker[];
};

export type CreateAccessGroupInput = {
  name: string;
  step_up_required?: boolean;
  app_id?: string | null;
  env_type_id?: string | null;
};

export type UpdateAccessGroupInput = {
  name: string;
  step_up_required?: boolean;
  app_id?: string | null;
  env_type_id?: string | null;
};

export type DeleteAccessGroupInput = {
  name: string;
  id: string;
};

export type AddAccessGroupIntegrationInput = {
  groupName: string;
  catalog_id?: string;
  catalog_version?: string;
  name?: string;
  kind?: "api_key" | "header" | "oauth" | "mcp";
  host?: string;
  header_name?: string;
  header_prefix?: string;
  query_param?: string;
  env_name?: string;
  path_prefix?: string;
  mcp_url?: string;
  mcp_transport?: "streamable-http" | "sse";
  static_headers?: Record<string, string>;
  user_fields?: Record<string, string>;
  secret?: string;
  oauth_client_secret?: string;
  oauth_authorize_url?: string;
  oauth_token_url?: string;
  oauth_scopes?: string;
  oauth_client_id?: string;
  logo_url?: string | null;
};

export type UpdateAccessGroupIntegrationInput = {
  groupName: string;
  integrationId: string;
  logo_url?: string | null;
};

function accessGroupPath(name: string, query?: { id?: string }) {
  const path = `/api/machine_vault/access-groups/${encodeURIComponent(name)}`;
  const id = query?.id?.trim();
  if (!id) return path;
  return `${path}?${new URLSearchParams({ id }).toString()}`;
}

const useConnectorCatalog = ({ enabled = true }: { enabled?: boolean } = {}) => {
  return useQuery({
    queryKey: [API_KEYS.CONNECTOR_CATALOG],
    queryFn: () => apiRequest<ConnectorCatalog>("/api/machine_vault/connector-catalog"),
    enabled,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
};

const useAccessGroups = ({ enabled = true }: { enabled?: boolean } = {}) => {
  return useQuery({
    queryKey: [API_KEYS.ACCESS_GROUPS],
    queryFn: () =>
      apiRequest<{ access_groups: AccessGroup[] }>("/api/machine_vault/access-groups").then(
        (body) => body.access_groups,
      ),
    enabled,
    retry: 1,
  });
};

const useAccessGroup = (name: string | null, { enabled = true }: { enabled?: boolean } = {}) => {
  return useQuery({
    queryKey: [API_KEYS.ACCESS_GROUP, name],
    queryFn: () => apiRequest<AccessGroup>(accessGroupPath(name ?? "")),
    enabled: enabled && Boolean(name),
    retry: 1,
  });
};

const useCreateAccessGroup = ({
  before,
  onSuccess,
  onError,
}: MutationOptions<AccessGroup, CreateAccessGroupInput> = {}) => {
  return useMutation({
    mutationFn: async (input: CreateAccessGroupInput) => {
      before?.(input);
      return apiRequest<AccessGroup>("/api/machine_vault/access-groups", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    onSuccess: (data, variables) => onSuccess?.({ data, variables }),
    onError: (error, variables) => onError?.({ error, variables }),
  });
};

const useUpdateAccessGroup = ({
  before,
  onSuccess,
  onError,
}: MutationOptions<AccessGroup, UpdateAccessGroupInput> = {}) => {
  return useMutation({
    mutationFn: async (input: UpdateAccessGroupInput) => {
      before?.(input);
      const { name, ...body } = input;
      return apiRequest<AccessGroup>(accessGroupPath(name), {
        method: "PATCH",
        body: JSON.stringify(body),
      });
    },
    onSuccess: (data, variables) => onSuccess?.({ data, variables }),
    onError: (error, variables) => onError?.({ error, variables }),
  });
};

const useDeleteAccessGroup = ({
  before,
  onSuccess,
  onError,
}: MutationOptions<{ removed: boolean }, DeleteAccessGroupInput> = {}) => {
  return useMutation({
    mutationFn: async (input: DeleteAccessGroupInput) => {
      before?.(input);
      return apiRequest<{ removed: boolean }>(accessGroupPath(input.name, { id: input.id }), {
        method: "DELETE",
      });
    },
    onSuccess: (data, variables) => onSuccess?.({ data, variables }),
    onError: (error, variables) => onError?.({ error, variables }),
  });
};

const useAddAccessGroupIntegration = ({
  before,
  onSuccess,
  onError,
}: MutationOptions<AccessGroupIntegration, AddAccessGroupIntegrationInput> = {}) => {
  return useMutation({
    mutationFn: async (input: AddAccessGroupIntegrationInput) => {
      before?.(input);
      const { groupName, ...body } = input;
      return apiRequest<AccessGroupIntegration>(`${accessGroupPath(groupName)}/integrations`, {
        method: "POST",
        body: JSON.stringify(body),
      });
    },
    onSuccess: (data, variables) => onSuccess?.({ data, variables }),
    onError: (error, variables) => onError?.({ error, variables }),
  });
};

export type StartAccessGroupOAuthInput = {
  groupName: string;
  integrationId: string;
  redirect_uri: string;
};

export type StartAccessGroupOAuthResult = {
  integration_id: string;
  status: string;
  authorize_url: string;
  state: string;
};

const useStartAccessGroupOAuth = ({
  before,
  onSuccess,
  onError,
}: MutationOptions<StartAccessGroupOAuthResult, StartAccessGroupOAuthInput> = {}) => {
  return useMutation({
    mutationFn: async (input: StartAccessGroupOAuthInput) => {
      before?.(input);
      const query = new URLSearchParams({ redirect_uri: input.redirect_uri }).toString();
      return apiRequest<StartAccessGroupOAuthResult>(
        `${accessGroupPath(input.groupName)}/oauth/${encodeURIComponent(input.integrationId)}/start?${query}`,
      );
    },
    onSuccess: (data, variables) => onSuccess?.({ data, variables }),
    onError: (error, variables) => onError?.({ error, variables }),
  });
};

const useUpdateAccessGroupIntegration = ({
  before,
  onSuccess,
  onError,
}: MutationOptions<AccessGroupIntegration, UpdateAccessGroupIntegrationInput> = {}) => {
  return useMutation({
    mutationFn: async (input: UpdateAccessGroupIntegrationInput) => {
      before?.(input);
      const { groupName, integrationId, ...body } = input;
      return apiRequest<AccessGroupIntegration>(
        `${accessGroupPath(groupName)}/integrations/${encodeURIComponent(integrationId)}`,
        {
          method: "PATCH",
          body: JSON.stringify(body),
        },
      );
    },
    onSuccess: (data, variables) => onSuccess?.({ data, variables }),
    onError: (error, variables) => onError?.({ error, variables }),
  });
};

const useDeleteAccessGroupIntegration = ({
  before,
  onSuccess,
  onError,
}: MutationOptions<{ removed: boolean }, { groupName: string; integrationId: string }> = {}) => {
  return useMutation({
    mutationFn: async ({ groupName, integrationId }: { groupName: string; integrationId: string }) => {
      before?.({ groupName, integrationId });
      return apiRequest<{ removed: boolean }>(
        `${accessGroupPath(groupName)}/integrations/${encodeURIComponent(integrationId)}`,
        { method: "DELETE" },
      );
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
  connectorCatalog: useConnectorCatalog,
  accessGroups: useAccessGroups,
  accessGroup: useAccessGroup,
  createAccessGroup: useCreateAccessGroup,
  updateAccessGroup: useUpdateAccessGroup,
  deleteAccessGroup: useDeleteAccessGroup,
  addAccessGroupIntegration: useAddAccessGroupIntegration,
  updateAccessGroupIntegration: useUpdateAccessGroupIntegration,
  startAccessGroupOAuth: useStartAccessGroupOAuth,
  deleteAccessGroupIntegration: useDeleteAccessGroupIntegration,
};
