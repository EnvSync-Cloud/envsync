import { useState } from "react";
import { Cable, Check, Copy } from "lucide-react";
import { Link } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { copyTextToClipboard } from "@/hooks/useClipboard";
import { orgMcpAgentsPath } from "@/lib/app-routes";
import { cn } from "@/lib/utils";

export type AgentAccessSource = "atrium_oauth" | "dcr";

export type AgentAccessItem = {
  id: string;
  client_id: string;
  client_name: string;
  approval_status: string;
  kind: "agent_access";
  source?: AgentAccessSource;
};

export type AgentAccessPendingAction = {
  id: string;
  type: "approve" | "revoke" | "deny";
};

function statusLabel(status: string) {
  if (status === "pending") return "Pending";
  if (status === "approved") return "Approved";
  if (status === "revoked") return "Revoked";
  if (status === "denied") return "Denied";
  return status;
}

function statusBadgeClass(status: string) {
  if (status === "approved") return "border-border font-normal text-accent-ink";
  if (status === "pending") return "border-amber-500/30 bg-amber-500/10 font-normal text-amber-200";
  if (status === "revoked" || status === "denied") {
    return "border-border font-normal text-red-400";
  }
  return "border-border font-normal text-muted-foreground";
}

export function AgentAccessSettingsLink() {
  return (
    <Link
      to={orgMcpAgentsPath()}
      data-testid="agent-access-settings-link"
      className="mt-3 block text-sm text-accent-ink"
    >
      MCP agents
    </Link>
  );
}

function agentSource(item: AgentAccessItem): AgentAccessSource {
  return item.source === "atrium_oauth" ? "atrium_oauth" : "dcr";
}

function CopyAgentIdButton({ itemId, value }: { itemId: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="h-8 px-2 text-muted-foreground"
      data-testid={`copy-agent-id-${itemId}`}
      aria-label={failed ? "Copy failed" : copied ? "Agent ID copied" : "Copy agent ID"}
      onClick={() => {
        setFailed(false);
        void copyTextToClipboard(value).then(
          () => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          },
          () => {
            setCopied(false);
            setFailed(true);
          },
        );
      }}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {failed ? "Copy failed" : copied ? "Copied" : "Copy"}
    </Button>
  );
}

export function AgentAccessQueue({
  items,
  registration,
  onToggle,
  onApprove,
  onRevoke,
  onDeny,
  registrationPending,
  pendingAction,
  actionsDisabled,
}: {
  items: AgentAccessItem[];
  registration: "off" | "on";
  onToggle?: (enabled: boolean) => void;
  onApprove?: (id: string) => void;
  onRevoke?: (id: string) => void;
  onDeny?: (id: string) => void;
  registrationPending?: boolean;
  pendingAction?: AgentAccessPendingAction | null;
  actionsDisabled?: boolean;
}) {
  const enabled = registration === "on";
  const toggleDisabled = Boolean(registrationPending);
  const actionsLocked = Boolean(actionsDisabled || pendingAction);

  return (
    <section data-testid="agent-access-queue" data-kind="agent_access" className="space-y-6">
      <Card className="border-border bg-card text-card-foreground">
        <CardHeader className="flex flex-col gap-4 space-y-0 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <CardTitle className="text-base font-medium text-foreground">Agent DCR registration</CardTitle>
            <CardDescription className="mt-1">
              When this is on, MCP agents can register as OAuth clients through Dynamic Client
              Registration. New agents wait here until someone approves them.
            </CardDescription>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <Badge
              variant="outline"
              data-testid="agent-dcr-status"
              className={
                enabled
                  ? "border-border font-normal text-accent-ink"
                  : "border-border font-normal text-muted-foreground"
              }
            >
              {enabled ? "On" : "Off"}
            </Badge>
            <button
              type="button"
              role="switch"
              aria-label="Agent DCR registration"
              aria-checked={enabled}
              data-testid="agent-dcr-registration"
              data-state={registration}
              disabled={toggleDisabled}
              onClick={() => onToggle?.(registration !== "on")}
              className={cn(
                "inline-flex h-6 w-11 shrink-0 appearance-none items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                enabled ? "bg-foreground" : "bg-input",
                toggleDisabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
              )}
            >
              <span
                className={cn(
                  "pointer-events-none block h-5 w-5 rounded-full bg-background shadow-lg ring-0 transition-transform",
                  enabled ? "translate-x-5" : "translate-x-0",
                )}
              />
            </button>
          </div>
        </CardHeader>
      </Card>

      <Card className="border-border bg-card text-card-foreground">
        <CardHeader>
          <CardTitle className="text-base font-medium text-foreground">Registered agents</CardTitle>
          <CardDescription>
            Pending DCR agents wait here until someone approves them. Revoke DCR access at any time.
            Atrium clients are listed for visibility.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {items.length === 0 ? (
            <div
              className="rounded-xl border border-dashed border-border bg-card/40 py-12 text-center"
              data-testid="mcp-agents-empty"
            >
              <Cable className="mx-auto mb-4 size-10 text-muted-foreground" />
              <h3 className="mb-2 text-base font-medium text-foreground">No MCP agents yet</h3>
              <p className="mx-auto max-w-md text-sm text-muted-foreground">
                Turn on Agent DCR registration, then connect an MCP client. Registered agents appear
                here for approval.
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="border-border hover:bg-transparent">
                  <TableHead>Agent</TableHead>
                  <TableHead>Agent ID</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => {
                  const thisPending = pendingAction?.id === item.id;
                  const status = item.approval_status;
                  const source = agentSource(item);
                  const dcr = source === "dcr";
                  return (
                    <TableRow
                      key={item.id}
                      className="border-border"
                      data-kind="agent_access"
                      data-client-id={item.client_id}
                      data-source={source}
                      data-testid={`agent-access-row-${item.id}`}
                    >
                      <TableCell>
                        <div className="flex flex-col gap-1">
                          <span className="font-medium text-foreground">{item.client_name}</span>
                          <Badge
                            variant="outline"
                            data-testid={`agent-source-${item.id}`}
                            className="w-fit font-normal text-muted-foreground"
                          >
                            {source === "atrium_oauth" ? "Atrium" : "DCR"}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex min-w-0 items-center gap-1.5">
                          <code
                            className="max-w-[14rem] truncate font-mono text-xs text-muted-foreground"
                            title={item.client_id}
                          >
                            {item.client_id}
                          </code>
                          <CopyAgentIdButton itemId={item.id} value={item.client_id} />
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          data-testid={`agent-status-${item.id}`}
                          className={statusBadgeClass(status)}
                        >
                          {statusLabel(status)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-2">
                          {status === "pending" ? (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                data-testid={`approve-agent-${item.id}`}
                                disabled={actionsLocked}
                                onClick={() => onApprove?.(item.id)}
                              >
                                {thisPending && pendingAction?.type === "approve" ? "Approving…" : "Approve"}
                              </Button>
                              {dcr ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                                  data-testid={`deny-agent-${item.id}`}
                                  disabled={actionsLocked}
                                  onClick={() => onDeny?.(item.id)}
                                >
                                  {thisPending && pendingAction?.type === "deny" ? "Denying…" : "Deny"}
                                </Button>
                              ) : null}
                            </>
                          ) : null}
                          {status === "approved" && dcr ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                              data-testid={`revoke-agent-${item.id}`}
                              disabled={actionsLocked}
                              onClick={() => onRevoke?.(item.id)}
                            >
                              {thisPending && pendingAction?.type === "revoke" ? "Revoking…" : "Revoke"}
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
