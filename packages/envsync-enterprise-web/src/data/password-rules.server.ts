import "@tanstack/react-start/server-only";
import { AppError } from "@shell/lib/app-error";
import { api } from "@shell/server/api.server";

import type { Rule } from "../components/common/password-rules";
import { ifAllowed } from "./allowed.server";

/** Null when this person, or their plan, can't see the rules. The API still decides. */
export async function readRules(): Promise<Rule[] | null> {
  const rules = await ifAllowed(api.dynamicSecrets.listVaultAccessPolicies(), null);
  return (
    rules?.map(({ id, subject, action, resource, effect }) => ({
      id,
      who: subject,
      action: action as Rule["action"],
      target: resource,
      allow: String(effect) === "allow",
    })) ?? null
  );
}

export type AllowedHost = { id: string; host: string; by: string | null; at: string | null };

export async function readAllowedHosts(): Promise<AllowedHost[] | null> {
  const hosts = await ifAllowed(api.dynamicSecrets.listEgressAllowlistHosts(), null);
  return (
    hosts?.map(({ id, host, created_by: by, created_at: at }) => ({ id, host, by: by ?? null, at: at ?? null })) ?? null
  );
}

export const readHosts = async () => (await readAllowedHosts())?.map(({ host }) => host) ?? null;

export async function addHost(host: string) {
  try {
    await api.dynamicSecrets.addEgressAllowlistHost({ host });
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== "EGRESS_HOST_BLOCKED") throw error;
    throw new AppError(`EnvSync never connects to ${host}, because it leads back to its own server.`, error.status);
  }
}
