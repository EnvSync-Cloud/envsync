import type { CreateVaultPolicyRequest } from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import { api } from "@shell/server/api.server";

import type { Rule } from "../components/common/password-rules";
import { readDatabases } from "./databases.server";
import { addHost, readAllowedHosts, readRules } from "./password-rules.server";
import { readRotations } from "./rotation.server";

export const loadPasswordRules = createServerFn().handler(async () => {
  const [rules, databases, rotations] = await Promise.all([readRules(), readDatabases(), readRotations()]);
  return { rules: rules ?? [], databases, rotations };
});

export const saveRule = createServerFn({ method: "POST" })
  .validator((rule: Omit<Rule, "id"> & { id?: string }) => rule)
  .handler(async ({ data: { id, who, action, target, allow } }) => {
    const rule = {
      subject: who,
      action: action as CreateVaultPolicyRequest.action,
      resource: target,
      effect: (allow ? "allow" : "deny") as CreateVaultPolicyRequest.effect,
    };
    if (id) await api.dynamicSecrets.updateVaultAccessPolicy(id, rule);
    else await api.dynamicSecrets.createVaultAccessPolicy(rule);
  });

export const deleteRule = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    await api.dynamicSecrets.deleteVaultAccessPolicy(id);
  });

export const loadAllowedHosts = createServerFn().handler(async () => {
  const [hosts, databases] = await Promise.all([readAllowedHosts(), readDatabases()]);
  return (hosts ?? []).map((allowed) => ({
    ...allowed,
    databases: databases.filter(({ host }) => host === allowed.host).length,
  }));
});

export const allowHost = createServerFn({ method: "POST" })
  .validator((host: string) => host)
  .handler(({ data: host }) => addHost(host));

export const removeHost = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    await api.dynamicSecrets.deleteEgressAllowlistHost(id);
  });
