import type { ChangeRequestResponse } from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import { AppError, rethrowDpopChallenge, unlessDpopChallenge } from "@/lib/app-error";
import type { KeyChange } from "@/lib/keys";
import { type ChangeRequest, isWaiting, type LiveKeys, type RequestItem } from "@/lib/requests";
import { api, apiJson } from "@/server/api.server";
import { openSecrets } from "@/server/key-writes.server";
import { readKeys } from "@/server/keys.server";

const requestOf = (raw: ChangeRequestResponse): ChangeRequest => {
  // The API has a third kind that its types leave out. Its message is made for a machine.
  const kind = raw.request_kind as ChangeRequest["kind"];
  return {
    id: raw.id,
    kind,
    projectId: raw.app_id,
    envId: raw.target_env_type_id,
    fromId: raw.source_env_type_id,
    title: raw.title,
    message: kind === "certificate" ? "" : raw.message,
    status: raw.status,
    by: raw.requested_by_user_id,
    at: raw.created_at,
    decidedBy: raw.reviewed_by_user_id,
    decidedAt: raw.reviewed_at,
    reason: raw.rejection_reason,
    changes: raw.env_item_count + raw.secret_item_count,
  };
};

/** Every request, or one project's. What they change stays on the server until one is opened. */
export const loadRequests = createServerFn({ method: "POST" })
  .validator((data: { projectId?: string }) => data)
  .handler(async ({ data: { projectId } }) => {
    const path = projectId ? `/api/change_request?app_id=${encodeURIComponent(projectId)}` : "/api/change_request";
    const list = await apiJson<ChangeRequestResponse[]>(path);
    return list.map(requestOf).sort((a, b) => b.at.localeCompare(a.at));
  });

async function readLive({ app_id, target_env_type_id }: ChangeRequestResponse): Promise<LiveKeys | null> {
  try {
    const [variables, secrets] = await Promise.all([
      readKeys(app_id, target_env_type_id, "variables"),
      readKeys(app_id, target_env_type_id, "secrets"),
    ]);
    return {
      variables: Object.fromEntries(variables.map(({ key, value }) => [key, value ?? ""])),
      secrets: secrets.map(({ key }) => key),
    };
  } catch (error) {
    rethrowDpopChallenge(error);
    // The environment may be gone, or closed to this person. The request can still be read.
    if (error instanceof AppError) return null;
    throw error;
  }
}

export const loadRequestItems = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    const request = await api.changeRequests.getChangeRequest(id);
    const live = isWaiting(request) ? await readLive(request) : null;
    const items: RequestItem[] = [
      ...request.secret_items.map(({ key, operation }) => ({
        kind: "secrets" as const,
        key,
        operation,
        before: null,
        after: null,
      })),
      ...request.env_items.map(({ key, operation, previous_value, proposed_value }) => ({
        kind: "variables" as const,
        key,
        operation,
        before: previous_value,
        after: operation === "DELETE" ? null : proposed_value,
      })),
    ];
    return { items: items.sort((a, b) => a.key.localeCompare(b.key)), live };
  });

type NewRequest = { projectId: string; envId: string; title: string; message: string };

const itemsOf = (changes: KeyChange[], kind: KeyChange["kind"]) =>
  changes
    .filter((change) => change.kind === kind)
    .map(({ key, operation, value }) => ({
      key,
      operation,
      proposed_value: operation === "DELETE" ? null : value,
    }));

async function requestChanges({ projectId, envId, title, message }: NewRequest, changes: KeyChange[]) {
  const { id } = await api.changeRequests.createDirectChangeRequest({
    app_id: projectId,
    target_env_type_id: envId,
    title: title.trim(),
    message: message.trim() || title.trim(),
    envs: itemsOf(changes, "variables"),
    secrets: itemsOf(changes, "secrets"),
  });
  return id;
}

export const createRequest = createServerFn({ method: "POST" })
  .validator((data: NewRequest & { changes: KeyChange[] }) => data)
  .handler(({ data: { changes, ...request } }) => requestChanges(request, changes));

type Promotion = NewRequest & {
  fromId: string;
  /** The keys to take along, or null for all of them. */
  only: Omit<KeyChange, "value">[] | null;
};

/** The API can only promote a whole environment. For a part of it, the values are gathered here. */
export const promote = createServerFn({ method: "POST" })
  .validator((data: Promotion) => data)
  .handler(async ({ data: { fromId, only, ...request } }) => {
    const { projectId, envId, title, message } = request;
    if (!only) {
      const { id } = await api.changeRequests.createPromotionChangeRequest({
        app_id: projectId,
        source_env_type_id: fromId,
        target_env_type_id: envId,
        title: title.trim(),
        message: message.trim(),
      });
      return id;
    }
    const secrets = only.filter(({ kind }) => kind === "secrets").map(({ key }) => key);
    const [variables, opened] = await Promise.all([
      readKeys(projectId, fromId, "variables"),
      openSecrets({ projectId, envId: fromId }, secrets),
    ]);
    const values = {
      variables: new Map(variables.map(({ key, value }) => [key, value])),
      secrets: new Map(opened.map(({ key, value }) => [key, value])),
    };
    const changes = only.map((change) => {
      const value = values[change.kind].get(change.key);
      if (value === undefined) throw new AppError(`${change.key} isn't there anymore.`, 404);
      return { ...change, value };
    });
    return requestChanges(request, changes);
  });

export const approveRequest = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    await api.changeRequests.approveChangeRequest(id);
  });

export const rejectRequest = createServerFn({ method: "POST" })
  .validator((data: { id: string; reason: string }) => data)
  .handler(async ({ data: { id, reason } }) => {
    await api.changeRequests.rejectChangeRequest(id, { rejection_reason: reason.trim() });
  });

export const cancelRequest = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    await api.changeRequests.cancelChangeRequest(id);
  });

export type AgentChange = {
  id: string;
  projectId: string;
  envId: string;
  key: string;
  operation: string;
  waiting: boolean;
  agent: string;
  at: string;
};

/** Secrets that connected agents asked for. They send the key and never a value. */
export const loadAgentChanges = createServerFn().handler(async (): Promise<AgentChange[]> => {
  const [changes, agents] = await Promise.all([
    api.mcp.listMcpChangeRequests(),
    api.mcp.listMcpAgentAccess().catch(unlessDpopChallenge({ items: [] })),
  ]);
  const names = new Map(agents.items.map((agent) => [agent.id, agent.client_name]));
  return changes.items
    .map((change) => ({
      id: change.id,
      projectId: change.app_id,
      envId: change.env_type_id,
      key: change.key,
      operation: change.operation,
      waiting: change.status === "pending",
      agent: names.get(change.agent_client_id ?? "") ?? "An agent",
      at: change.created_at,
    }))
    .sort((a, b) => b.at.localeCompare(a.at));
});

export const approveAgentChange = createServerFn({ method: "POST" })
  .validator((data: { id: string; value: string }) => data)
  .handler(async ({ data: { id, value } }) => {
    await api.mcp.approveMcpChangeRequest(id, { value });
  });
