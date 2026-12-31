import type { CreateLogForwardingRequest } from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import { messageOf } from "@shell/lib/app-error";
import { api } from "@shell/server/api.server";

import { addressOf, configOf, type DestinationForm } from "../components/log-forwarding/destinations";

export const loadDestinations = createServerFn().handler(async () => {
  const rows = await api.logForwarding.getLogForwardingConfigs();
  return rows
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.provider_type as string,
      address: addressOf(row.provider_type, row.config),
      on: row.enabled,
    }));
});
export type Destination = Awaited<ReturnType<typeof loadDestinations>>[number];

/** Resolves to what went wrong with the test. The destination is there either way. */
export const addDestination = createServerFn({ method: "POST" })
  .validator((form: DestinationForm) => form)
  .handler(async ({ data }) => {
    const { id } = await api.logForwarding.createLogForwardingConfig({
      name: data.name.trim(),
      provider_type: data.kind as CreateLogForwardingRequest.provider_type,
      config: configOf(data),
    });
    try {
      await api.logForwarding.testLogForwardingConfig(id);
      return null;
    } catch (error) {
      return messageOf(error);
    }
  });

export const updateDestination = createServerFn({ method: "POST" })
  .validator((change: { id: string; name?: string; on?: boolean }) => change)
  .handler(async ({ data: { id, name, on } }) => {
    await api.logForwarding.updateLogForwardingConfig(id, { name, enabled: on });
  });

export const testDestination = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    await api.logForwarding.testLogForwardingConfig(data);
  });

export const deleteDestination = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    await api.logForwarding.deleteLogForwardingConfig(data);
  });
