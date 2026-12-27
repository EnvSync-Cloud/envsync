import { useEffect, useState } from "react";

import { apiRequest } from "@/api";
import {
  AgentAccessQueue,
  type AgentAccessItem,
} from "@/components/org-settings/agent-access-queue";

type QueueResponse = { items?: AgentAccessItem[] };
type FlagResponse = { agent_dcr_registration?: boolean };

export default function AgentAccessPage() {
  const [items, setItems] = useState<AgentAccessItem[]>([]);
  const [registration, setRegistration] = useState<"off" | "on">("off");
  const [error, setError] = useState("");

  async function load() {
    const [queue, flag] = await Promise.all([
      apiRequest<QueueResponse>("/api/mcp/agent-access"),
      apiRequest<FlagResponse>("/api/mcp/agent-dcr"),
    ]);
    setItems(Array.isArray(queue.items) ? queue.items : []);
    setRegistration(flag.agent_dcr_registration ? "on" : "off");
  }

  useEffect(() => {
    let cancelled = false;
    void load().catch((err: unknown) => {
      if (!cancelled) setError(err instanceof Error ? err.message : "MCP agents could not be loaded");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-6">
      <h1 className="text-lg font-medium text-foreground" data-testid="mcp-agents-header">
        MCP agents
      </h1>
      {error ? <p className="text-sm text-muted-foreground">{error}</p> : null}
      <AgentAccessQueue
        items={items}
        registration={registration}
        onToggle={(enabled) => {
          void apiRequest("/api/mcp/agent-dcr", {
            method: "PATCH",
            body: JSON.stringify({ enabled }),
          })
            .then(() => load())
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : "Agent DCR registration was not updated");
            });
        }}
        onApprove={(id) => {
          void apiRequest(`/api/mcp/agent-access/${id}/approve`, { method: "POST" })
            .then(() => load())
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : "MCP agent was not approved");
            });
        }}
      />
    </div>
  );
}
