import { useCallback, useEffect, useRef, useState } from "react";
import { Cable, RefreshCw } from "lucide-react";

import { apiRequest } from "@/api";
import { PageDescription } from "@/components/PageShell";
import {
  AgentAccessQueue,
  type AgentAccessItem,
  type AgentAccessPendingAction,
} from "@/components/org-settings/agent-access-queue";
import { Button } from "@/components/ui/button";
import { ErrorAlert } from "@/components/ui/error-alert";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type QueueResponse = { items?: AgentAccessItem[] };
type FlagResponse = { agent_dcr_registration?: boolean };

function asError(err: unknown, fallback: string) {
  return err instanceof Error ? err : new Error(fallback);
}

export default function AgentAccessPage() {
  const [items, setItems] = useState<AgentAccessItem[]>([]);
  const [registration, setRegistration] = useState<"off" | "on">("off");
  const [error, setError] = useState<unknown>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [registrationPending, setRegistrationPending] = useState(false);
  const [pendingAction, setPendingAction] = useState<AgentAccessPendingAction | null>(null);
  const loadGeneration = useRef(0);

  const load = useCallback(async () => {
    const generation = ++loadGeneration.current;
    try {
      const [queue, flag] = await Promise.all([
        apiRequest<QueueResponse>("/api/mcp/agent-access"),
        apiRequest<FlagResponse>("/api/mcp/agent-dcr"),
      ]);
      if (generation !== loadGeneration.current) return;
      setItems(Array.isArray(queue.items) ? queue.items : []);
      setRegistration(flag.agent_dcr_registration ? "on" : "off");
    } catch (err) {
      if (generation !== loadGeneration.current) return;
      throw err;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void load()
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(asError(err, "MCP agents could not be loaded"));
        }
      })
      .finally(() => {
        if (!cancelled) setInitialLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const busy = refreshing || registrationPending || pendingAction !== null;

  if (initialLoading) {
    return (
      <div className="animate-page-enter space-y-6">
        <div className="flex items-center justify-between">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-9 w-28" />
        </div>
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  return (
    <div className="animate-page-enter space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <Cable className="size-5 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <h1
              className="text-xl font-semibold tracking-tight text-foreground"
              data-testid="mcp-agents-header"
            >
              MCP Agents
            </h1>
            <PageDescription>
              Review MCP Dynamic Client Registration (DCR) and Atrium OAuth clients that want to
              connect to this organization.
            </PageDescription>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          data-testid="mcp-agents-refresh"
          disabled={busy}
          onClick={() => {
            setError(null);
            setRefreshing(true);
            void load()
              .catch((err: unknown) => {
                setError(asError(err, "MCP agents could not be loaded"));
              })
              .finally(() => setRefreshing(false));
          }}
        >
          <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
          Refresh
        </Button>
      </div>

      {error ? <ErrorAlert error={error} onDismiss={() => setError(null)} /> : null}

      <AgentAccessQueue
        items={items}
        registration={registration}
        registrationPending={registrationPending}
        pendingAction={pendingAction}
        actionsDisabled={busy}
        onToggle={(enabled) => {
          setRegistrationPending(true);
          setError(null);
          void apiRequest("/api/mcp/agent-dcr", {
            method: "PATCH",
            body: JSON.stringify({ enabled }),
          })
            .then(() => load())
            .catch((err: unknown) => {
              setError(asError(err, "Agent DCR registration was not updated"));
            })
            .finally(() => setRegistrationPending(false));
        }}
        onApprove={(id) => {
          setPendingAction({ id, type: "approve" });
          setError(null);
          void apiRequest(`/api/mcp/agent-access/${id}/approve`, { method: "POST" })
            .then(() => load())
            .catch((err: unknown) => {
              setError(asError(err, "MCP agent was not approved"));
            })
            .finally(() => setPendingAction(null));
        }}
        onDeny={(id) => {
          setPendingAction({ id, type: "deny" });
          setError(null);
          void apiRequest(`/api/mcp/agent-access/${id}/revoke`, { method: "POST" })
            .then(() => load())
            .catch((err: unknown) => {
              setError(asError(err, "MCP agent was not denied"));
            })
            .finally(() => setPendingAction(null));
        }}
        onRevoke={(id) => {
          setPendingAction({ id, type: "revoke" });
          setError(null);
          void apiRequest(`/api/mcp/agent-access/${id}/revoke`, { method: "POST" })
            .then(() => load())
            .catch((err: unknown) => {
              setError(asError(err, "MCP agent was not revoked"));
            })
            .finally(() => setPendingAction(null));
        }}
      />
    </div>
  );
}
