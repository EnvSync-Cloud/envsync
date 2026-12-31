import type {
  CreateIntegrationBindingRequest,
  CreateManualSyncRunRequest,
  CreateProviderConnectionRequest,
  EnvTypeMapping,
  IntegrationBinding,
  SyncRun,
} from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import { AppError } from "@shell/lib/app-error";
import { api } from "@shell/server/api.server";
import { eachOf } from "@shell/server/keys.server";

import { ifAllowed } from "./allowed.server";
import { type Place, type Send, type SentPlace, stepsOf, type SyncEvent } from "../components/integrations/places";
import { findService } from "../components/integrations/services";

const text = (value: unknown) => (typeof value === "string" ? value : "");

function placeFrom(mapping: EnvTypeMapping, binding: IntegrationBinding): Place {
  const remote = findService(binding.provider_type)?.remote;
  const kept = remote?.at === "binding" ? binding.metadata : mapping.metadata;
  return {
    id: mapping.id,
    bindingId: binding.id,
    connectionId: binding.provider_connection_id,
    service: binding.provider_type,
    env: mapping.env_type_id,
    target: mapping.target_identifier,
    remote: remote?.at === "branch" || !remote ? text(mapping.branch_ref) : text(kept[remote.key]),
    folder: text(mapping.path_prefix),
    prefix: text(binding.metadata.name_prefix) || text(mapping.metadata.name_prefix),
    on: binding.is_enabled,
  };
}

async function readPlaces(projectId: string): Promise<Place[]> {
  const [bindings, mappings] = await Promise.all([
    api.enterprise.listEnterpriseIntegrationBindings(projectId),
    api.enterprise.listEnterpriseEnvTypeMappings(projectId),
  ]);
  return mappings.flatMap((mapping) => {
    const binding = bindings.find((one) => one.id === mapping.integration_binding_id);
    return binding ? [placeFrom(mapping, binding)] : [];
  });
}

function reasonOf(error: string | null | undefined) {
  const off = error?.match(/^Provider connection (.+) is not active\.$/)?.[1];
  return off ? `${off} is turned off. Turn it on in the organization settings.` : (error ?? null);
}

function sendFrom(run: SyncRun): Send {
  const { summary, places } = run.metadata as {
    summary?: { env_count: number; secret_count: number };
    places?: SentPlace[];
  };
  const { completed_at: end, started_at: start, status } = run;
  return {
    id: run.id,
    projectId: run.app_id ?? null,
    service: run.provider_type,
    state: status === "succeeded" ? "done" : status === "failed" ? "failed" : "running",
    at: start,
    seconds: end ? Math.round((new Date(end).getTime() - new Date(start).getTime()) / 1000) : null,
    by: run.actor_user_id ?? null,
    error: reasonOf(run.error_message),
    keys: summary ? summary.env_count + summary.secret_count : null,
    places: Array.isArray(places) ? places : [],
  };
}

/** Without what each connection signs in with. That stays on the server. */
async function readConnections() {
  const connections = await api.enterprise.listEnterpriseProviderConnections();
  return connections.map(({ id, provider_type, name, status }) => ({
    id,
    service: provider_type as string,
    name,
    state: status as "active" | "inactive" | "error",
  }));
}
export type Connection = Awaited<ReturnType<typeof readConnections>>[number];

async function readSends() {
  const runs = await api.enterprise.listEnterpriseSyncRuns();
  return runs.map(sendFrom).sort((a, b) => b.at.localeCompare(a.at));
}

type ProjectIntegrations = { places: Place[]; connections: Connection[]; sends: Send[] };

export const loadProjectIntegrations = createServerFn({ method: "POST" })
  .validator((projectId: string) => projectId)
  .handler(async ({ data: projectId }): Promise<ProjectIntegrations> => {
    // Someone may manage a project without managing the organization, which owns the last two.
    const [places, connections, sends] = await Promise.all([
      ifAllowed(readPlaces(projectId), []),
      ifAllowed(readConnections(), []),
      ifAllowed(readSends(), []),
    ]);
    return { places, connections, sends: sends.filter((send) => send.projectId === projectId) };
  });

export type UsedConnection = Connection & { places: number; projects: string[] };

export const loadConnections = createServerFn({ method: "POST" })
  .validator((projectIds: string[]) => projectIds)
  .handler(async ({ data: projectIds }): Promise<UsedConnection[]> => {
    const [connections, places] = await Promise.all([
      ifAllowed(readConnections(), []),
      eachOf(projectIds, (id) => ifAllowed(readPlaces(id), [])),
    ]);
    return connections.map((connection) => {
      const using = places.map((list) => list.filter((place) => place.connectionId === connection.id));
      return {
        ...connection,
        places: using.flat().length,
        projects: projectIds.filter((_, index) => using[index]!.length > 0),
      };
    });
  });

export const loadSyncHistory = createServerFn({ method: "POST" })
  .validator((lockedProjectIds: string[]) => lockedProjectIds)
  .handler(async ({ data: ids }) => {
    const [sends, places] = await Promise.all([
      ifAllowed(readSends(), []),
      eachOf(ids, (id) => ifAllowed(readPlaces(id), [])),
    ]);
    return { sends, locked: ids.filter((_, index) => places[index]!.length > 0) };
  });

export const loadSteps = createServerFn()
  .validator((send: { id: string; service: string }) => send)
  .handler(async ({ data }) => {
    const events: SyncEvent[] = await api.enterprise.listEnterpriseSyncAuditEvents(data.id);
    return stepsOf(events, data.service);
  });

/** The API sends every place of one service in a project together. */
export const sendNow = createServerFn({ method: "POST" })
  .validator((data: { projectId: string; service: string }) => data)
  .handler(async ({ data: { projectId, service } }) => {
    const places = (await readPlaces(projectId)).filter((place) => place.on && place.service === service);
    const run = await api.enterprise.createEnterpriseManualSyncRun({
      app_id: projectId,
      provider_type: service as CreateManualSyncRunRequest.provider_type,
      metadata: {
        source: "dashboard",
        places: places.map(({ id, env, target, remote }) => ({ id, env, target, remote })),
      },
    });
    return sendFrom(run);
  });

export type PlaceForm = Pick<Place, "connectionId" | "env" | "target" | "remote" | "folder" | "prefix">;
type SavePlace = PlaceForm & { projectId: string; service: string; place?: Pick<Place, "id" | "bindingId"> };

export const savePlace = createServerFn({ method: "POST" })
  .validator((form: SavePlace) => form)
  .handler(async ({ data }) => {
    const { projectId, service, place } = data;
    const remote = findService(service)?.remote;
    const [bindings, mappings] = place
      ? await Promise.all([
          api.enterprise.listEnterpriseIntegrationBindings(projectId),
          api.enterprise.listEnterpriseEnvTypeMappings(projectId),
        ])
      : [[], []];
    const kept = {
      binding: { ...bindings.find((one) => one.id === place?.bindingId)?.metadata },
      mapping: { ...mappings.find((one) => one.id === place?.id)?.metadata },
    };
    kept.binding.name_prefix = data.prefix.trim();
    // The binding's prefix wins, but an empty one would let this one through.
    delete kept.mapping.name_prefix;
    if (service === "azure-devops") kept.binding.variable_group_id = data.target.trim();
    if (remote && remote.at !== "branch") kept[remote.at][remote.key] = data.remote.trim();
    const target = {
      target_identifier: data.target.trim(),
      branch_ref: remote?.at === "branch" ? data.remote.trim() : null,
      path_prefix: data.folder.trim() || null,
      metadata: kept.mapping,
    };
    if (place) {
      await api.enterprise.updateEnterpriseIntegrationBinding(projectId, place.bindingId, { metadata: kept.binding });
      await api.enterprise.updateEnterpriseEnvTypeMapping(projectId, place.id, target);
      return;
    }
    const binding = await api.enterprise.createEnterpriseIntegrationBinding(projectId, {
      provider_connection_id: data.connectionId,
      provider_type: service as CreateIntegrationBindingRequest.provider_type,
      metadata: kept.binding,
    });
    await api.enterprise.createEnterpriseEnvTypeMapping(projectId, {
      ...target,
      env_type_id: data.env,
      integration_binding_id: binding.id,
    });
  });

export const pausePlace = createServerFn({ method: "POST" })
  .validator((data: { projectId: string; bindingId: string; on: boolean }) => data)
  .handler(async ({ data: { projectId, bindingId, on } }) => {
    await api.enterprise.updateEnterpriseIntegrationBinding(projectId, bindingId, { is_enabled: on });
  });

type ConnectForm = { service: string; name: string; account: Record<string, string>; token: string };

const filled = (values: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(values).flatMap(([key, value]) => (value.trim() ? [[key, value.trim()]] : [])),
  );

/** A connection hands its settings back whole, so the token goes in a secret and it holds the name. */
async function keepToken(service: string, connection: string, value: string) {
  const known = findService(service)!;
  const key = `${service}_${known.token.key}_${crypto.randomUUID().slice(0, 6)}`.toUpperCase().replace(/-/g, "_");
  await api.enterprise.createEnterpriseOrgSecret({
    key,
    value: value.trim(),
    description: `What ${connection} signs in with`,
    metadata: { provider_refs: [service] },
  });
  return { [`${known.token.key}_secret_ref`]: key };
}

export const connectService = createServerFn({ method: "POST" })
  .validator((form: ConnectForm) => form)
  .handler(async ({ data: { service, name, account, token } }) => {
    if (!findService(service)) throw new AppError("EnvSync can't connect to that service.", 400);
    await api.enterprise.createEnterpriseProviderConnection({
      provider_type: service as CreateProviderConnectionRequest.provider_type,
      name: name.trim(),
      status: "active" as CreateProviderConnectionRequest.status,
      auth_config: { ...filled(account), ...(await keepToken(service, name.trim(), token)) },
      metadata: {},
    });
  });

type Reconnect = { id: string; account: Record<string, string>; token: string };

export const reconnectService = createServerFn({ method: "POST" })
  .validator((form: Reconnect) => form)
  .handler(async ({ data: { id, account, token } }) => {
    const connections = await api.enterprise.listEnterpriseProviderConnections();
    const connection = connections.find((one) => one.id === id);
    const service = findService(connection?.provider_type);
    if (!connection || !service) throw new AppError("That connection isn't there any more.", 404);
    const { [service.token.key]: _plain, ...settings } = connection.auth_config;
    const secretKey = settings[`${service.token.key}_secret_ref`];
    const secret = (await api.enterprise.listEnterpriseOrgSecrets()).find((one) => one.key === secretKey);
    if (secret) await api.enterprise.updateEnterpriseOrgSecret(secret.id, { value: token.trim() });
    const reference = secret ? {} : await keepToken(service.id, connection.name, token);
    await api.enterprise.updateEnterpriseProviderConnection(id, {
      auth_config: { ...settings, ...filled(account), ...reference },
      status: "active" as CreateProviderConnectionRequest.status,
    });
  });

export const switchConnection = createServerFn({ method: "POST" })
  .validator((data: { id: string; on: boolean }) => data)
  .handler(async ({ data: { id, on } }) => {
    const status = (on ? "active" : "inactive") as CreateProviderConnectionRequest.status;
    await api.enterprise.updateEnterpriseProviderConnection(id, { status });
  });
