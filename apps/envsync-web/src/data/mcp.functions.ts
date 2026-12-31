import { createServerFn } from "@tanstack/react-start";

import { apiJson } from "@/server/api.server";

export type AgentAppStatus = "pending" | "approved" | "revoked";
export type AgentApp = {
  id: string;
  name: string;
  clientId: string;
  status: AgentAppStatus;
  /** It described itself with a web page instead of asking EnvSync for an ID. */
  hasOwnPage: boolean;
};

type RawApp = {
  id: string;
  client_id: string;
  client_name: string;
  approval_status: AgentAppStatus;
  atrium_client_id: string | null;
  is_cimd: boolean;
};

export const loadAgentApps = createServerFn().handler(async () => {
  const [list, joining, server] = await Promise.all([
    apiJson<{ items: RawApp[] }>("/api/mcp/agent-access"),
    apiJson<{ agent_dcr_registration: boolean }>("/api/mcp/agent-dcr"),
    apiJson<{ resource: string }>("/.well-known/oauth-protected-resource"),
  ]);
  const apps = list.items.map(
    (app): AgentApp => ({
      id: app.id,
      name: app.client_name,
      clientId: app.atrium_client_id ?? app.client_id,
      status: app.approval_status,
      hasOwnPage: app.is_cimd,
    }),
  );
  return { apps, joining: joining.agent_dcr_registration, address: server.resource };
});

export const decideAgentApp = createServerFn({ method: "POST" })
  .validator((input: { id: string; allow: boolean }) => input)
  .handler(async ({ data: { id, allow } }) => {
    const step = allow ? "approve" : "revoke";
    await apiJson(`/api/mcp/agent-access/${encodeURIComponent(id)}/${step}`, { method: "POST" });
  });

export const setAgentSignUp = createServerFn({ method: "POST" })
  .validator((enabled: boolean) => enabled)
  .handler(async ({ data: enabled }) => {
    await apiJson("/api/mcp/agent-dcr", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
  });
