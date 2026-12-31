import type { UpdateWebhookRequest, WebhookResponse } from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import type { WebhookKind } from "@/lib/webhooks";
import { api, apiJson } from "@/server/api.server";
import { everyPage, readMembers } from "@/server/people.server";

export const loadWebhooks = createServerFn().handler(async () => {
  const [webhooks, people] = await Promise.all([
    everyPage<WebhookResponse>("/api/webhook"),
    readMembers(),
  ]);
  return webhooks
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((hook) => ({
      id: hook.id,
      name: hook.name,
      // The rest of an address can be a password, so it is asked for by itself.
      ending: hook.url.slice(-5),
      kind: hook.webhook_type as WebhookKind,
      projectId: hook.linked_to === "app" ? hook.app_id : null,
      events: hook.event_types,
      active: hook.is_active,
      lastSent: hook.last_triggered_at,
      by: people.find((person) => person.id === hook.user_id) ?? null,
    }));
});
export type Webhook = Awaited<ReturnType<typeof loadWebhooks>>[number];

export const loadWebhookAddress = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => (await api.webhooks.getWebhook(data)).url);

type SaveWebhook = Pick<Webhook, "name" | "kind" | "projectId" | "active"> & {
  id?: string;
  address: string;
  /** Left out when they stay as they are: the API fails on every change that names them. */
  events?: string[];
};

export const saveWebhook = createServerFn({ method: "POST" })
  .validator((data: SaveWebhook) => data)
  .handler(async ({ data: { id, name, address, kind, projectId, events, active } }) => {
    const body = {
      url: address,
      event_types: events,
      webhook_type: kind as UpdateWebhookRequest.webhook_type,
      linked_to: (projectId ? "app" : "org") as UpdateWebhookRequest.linked_to,
      app_id: projectId ?? undefined,
    };
    if (id) {
      await api.webhooks.updateWebhook(id, { ...body, is_active: active });
      return;
    }
    // Answers with the new ID alone, whatever its type says.
    const created = await apiJson<string>("/api/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, ...body }),
    });
    // A new webhook is always on.
    if (!active) await api.webhooks.updateWebhook(created, { is_active: false });
  });

export const switchWebhook = createServerFn({ method: "POST" })
  .validator((data: { id: string; active: boolean }) => data)
  .handler(async ({ data: { id, active } }) => {
    await api.webhooks.updateWebhook(id, { is_active: active });
  });

export const deleteWebhook = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    await api.webhooks.deleteWebhook(data);
  });
