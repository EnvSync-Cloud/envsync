import { createServerFn } from "@tanstack/react-start";

import type { FeatureId } from "@/lib/feature-switches";
import { api } from "@/server/api.server";

type Switches = Partial<Record<FeatureId, boolean>>;

/** Whether each switch is on. One that isn't there can't be switched here, such as an agent feature the plan leaves out. */
export const loadSwitches = createServerFn({ method: "POST" })
  .validator((has: { agents: boolean; vault: boolean }) => has)
  .handler(async ({ data: has }): Promise<Switches> => {
    const [org, agents, vault] = await Promise.all([
      api.organizations.getOrg(),
      has.agents ? api.mcp.getMcpAgentDcr() : null,
      has.vault ? api.tokenVault.getTokenVaultSettings() : null,
    ]);
    return {
      agents: agents?.agent_dcr_registration,
      commandLine: org.metadata?.cli_devices_require_approval === true,
      // The whole installation can have the vault off, and then an organization can't turn it on.
      vault: vault?.process_enabled ? vault.org_enabled : undefined,
    };
  });

export const switchFeature = createServerFn({ method: "POST" })
  .validator((data: { id: FeatureId; on: boolean }) => data)
  .handler(async ({ data: { id, on } }) => {
    if (id === "agents") await api.mcp.updateMcpAgentDcr({ enabled: on });
    else if (id === "vault") await api.tokenVault.setTokenVaultEnabled({ enabled: on });
    else await api.organizations.updateOrg({ cli_devices_require_approval: on });
  });
