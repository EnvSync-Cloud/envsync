import type { ApiKeyResponse } from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import { api } from "@/server/api.server";
import { everyPage, readMembers } from "@/server/people.server";

/** The API keeps no name of its own for a key, only a description. That is its name here. */
export const loadApiKeys = createServerFn().handler(async () => {
  const [keys, people] = await Promise.all([everyPage<ApiKeyResponse>("/api/api_key"), readMembers()]);
  return keys
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((key) => ({
      id: key.id,
      name: key.description || "Unnamed key",
      hint: key.key_hint,
      active: key.is_active,
      lastUsed: key.last_used_at,
      by: people.find((person) => person.id === key.user_id) ?? null,
    }));
});
export type ApiKey = Awaited<ReturnType<typeof loadApiKeys>>[number];

export const createApiKey = createServerFn({ method: "POST" })
  .validator((name: string) => name)
  .handler(async ({ data }) => {
    const { key } = await api.apiKeys.createApiKey({ name: data, description: data });
    return key;
  });

export const updateApiKey = createServerFn({ method: "POST" })
  .validator((data: { id: string; name?: string; active?: boolean }) => data)
  .handler(async ({ data: { id, name, active } }) => {
    await api.apiKeys.updateApiKey(id, { description: name, is_active: active });
  });

export const rotateApiKey = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    const { newKey } = await api.apiKeys.regenerateApiKey(data);
    return newKey;
  });

export const deleteApiKey = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    await api.apiKeys.deleteApiKey(data);
  });
