import type { ServiceTokenResponse } from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import { foldTokens, type Token, type TokenScope } from "@/components/project-settings/tokens";
import { api } from "@/server/api.server";
import { everyPage } from "@/server/people.server";

export const loadTokens = createServerFn()
  .validator((projectId: string) => projectId)
  .handler(async ({ data: projectId }) => {
    const records = await everyPage<ServiceTokenResponse>("/api/service_token");
    return foldTokens(
      records
        .filter((one) => one.app_id === projectId)
        .map((one) => ({
          id: one.id,
          name: one.name,
          write: one.permissions.write,
          scopes: one.scopes.map(({ env_type_id, path }) => ({ env: env_type_id ?? null, path: path ?? "/" })),
          replaces: one.rotated_from_id,
          graceUntil: one.grace_until,
          expiresAt: one.expires_at,
          lastUsed: one.last_used_at,
          createdAt: one.created_at,
        })),
    );
  });

type NewToken = { projectId: string; name: string; scopes: TokenScope[]; write: boolean; days: number };

/** Answers with the token itself, which the API shows only this once. */
export const createToken = createServerFn({ method: "POST" })
  .validator((form: NewToken) => form)
  .handler(async ({ data: { projectId, name, scopes, write, days } }) => {
    const { token } = await api.serviceTokens.createServiceToken({
      name: name.trim(),
      app_id: projectId,
      permissions: { read: true, write },
      scopes: scopes.map(({ env, path }) => ({ env_type_id: env, path })),
      expires_in_days: days,
    });
    return token;
  });

export const rotateToken = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    const { token } = await api.serviceTokens.rotateServiceToken(id, { grace_hours: 24 });
    return token;
  });

export const revokeOldValue = createServerFn({ method: "POST" })
  .validator(({ older }: Pick<Token, "older">) => ({ older }))
  .handler(async ({ data: { older } }) => {
    for (const id of older) await api.serviceTokens.deleteServiceToken(id);
  });

/** The newest value goes first. If the rest fails, the token no longer looks alive. */
export const revokeToken = createServerFn({ method: "POST" })
  .validator(({ id, older }: Pick<Token, "id" | "older">) => ({ id, older }))
  .handler(async ({ data: { id, older } }) => {
    for (const one of [id, ...older]) await api.serviceTokens.deleteServiceToken(one);
  });

export const saveProject = createServerFn({ method: "POST" })
  .validator((form: { id: string; name: string; description: string }) => form)
  .handler(async ({ data: { id, name, description } }) => {
    await api.applications.updateApp(id, { name: name.trim(), description: description.trim() });
  });

export const deleteProject = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    await api.applications.deleteApp(id);
  });
