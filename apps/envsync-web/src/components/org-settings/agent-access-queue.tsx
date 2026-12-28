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
import {
  displayInitials,
  isCimdClientId,
  sanitizeClientUri,
  sanitizeDisplayName,
  sanitizeLogoUri,
} from "@/lib/cimd-client-display";
import { cn } from "@/lib/utils";

export type AgentAccessSource = "atrium_oauth" | "dcr";

export type AgentAccessItem = {
  id: string;
  client_id: string;
  client_name: string;
  approval_status: string;
  kind: "agent_access";
  source?: AgentAccessSource;
  atrium_client_id?: string | null;
  logo_uri?: string | null;
  client_uri?: string | null;
  is_cimd?: boolean;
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

function oauthClientId(item: AgentAccessItem): string {
  const atriumId = typeof item.atrium_client_id === "string" ? item.atrium_client_id.trim() : "";
  return atriumId || item.client_id;
}

function displayedClientId(item: AgentAccessItem): string {
  return agentSource(item) === "atrium_oauth" ? oauthClientId(item) : item.client_id;
}

function agentDisplayName(item: AgentAccessItem): string {
  return sanitizeDisplayName(item.client_name) || displayedClientId(item);
}

function agentIsCimd(item: AgentAccessItem): boolean {
  if (item.is_cimd === true) return true;
  return agentSource(item) === "atrium_oauth" && isCimdClientId(oauthClientId(item));
}

function AgentLogo({ itemId, name, logoUri }: { itemId: string; name: string; logoUri: string | null }) {
  const src = sanitizeLogoUri(logoUri);
  const [failed, setFailed] = useState(false);
  const initials = displayInitials(name);

  if (!src || failed) {
    return (
      <div
        className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-[11px] font-medium text-muted-foreground"
        data-testid={`agent-logo-fallback-${itemId}`}
        aria-hidden="true"
      >
        {initials}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt=""
      referrerPolicy="no-referrer"
      crossOrigin="anonymous"
      data-testid={`agent-logo-${itemId}`}
      className="size-8 shrink-0 rounded-md object-cover"
      onError={() => setFailed(true)}
    />
  );
}

function CopyAgentIdButton({
  itemId,
  value,
  label,
}: {
  itemId: string;
  value: string;
  label: string;
}) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="h-8 px-2 text-muted-foreground"
      data-testid={`copy-agent-id-${itemId}`}
      aria-label={failed ? "Copy failed" : copied ? `${label} copied` : `Copy ${label}`}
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
            Atrium OAuth and CIMD clients are listed for visibility.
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
                  const name = agentDisplayName(item);
                  const clientId = displayedClientId(item);
                  const cimd = agentIsCimd(item);
                  const clientUri = source === "atrium_oauth" ? sanitizeClientUri(item.client_uri) : null;
                  return (
                    <TableRow
                      key={item.id}
                      className="border-border"
                      data-kind="agent_access"
                      data-client-id={item.client_id}
                      data-oauth-client-id={source === "atrium_oauth" ? oauthClientId(item) : undefined}
                      data-source={source}
                      data-is-cimd={cimd ? "true" : undefined}
                      data-testid={`agent-access-row-${item.id}`}
                    >
                      <TableCell>
                        <div className="flex items-start gap-3">
                          <AgentLogo itemId={item.id} name={name} logoUri={source === "atrium_oauth" ? item.logo_uri ?? null : null} />
                          <div className="flex min-w-0 flex-col gap-1">
                            <span className="font-medium text-foreground">{name}</span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge
                                variant="outline"
                                data-testid={`agent-source-${item.id}`}
                                className="w-fit font-normal text-muted-foreground"
                              >
                                {source === "atrium_oauth" ? "Atrium OAuth" : "DCR"}
                              </Badge>
                              {cimd ? (
                                <Badge
                                  variant="outline"
                                  data-testid={`agent-cimd-${item.id}`}
                                  className="w-fit font-normal text-muted-foreground"
                                >
                                  CIMD
                                </Badge>
                              ) : null}
                              {source === "atrium_oauth" ? (
                                <Badge
                                  variant="outline"
                                  data-testid={`agent-unverified-${item.id}`}
                                  className="w-fit border-amber-500/30 bg-amber-500/10 font-normal text-amber-200"
                                >
                                  Unverified
                                </Badge>
                              ) : null}
                            </div>
                            {clientUri ? (
                              <a
                                href={clientUri}
                                target="_blank"
                                rel="noopener noreferrer"
                                data-testid={`agent-client-uri-${item.id}`}
                                className="w-fit text-xs text-accent-ink hover:underline"
                              >
                                Client website
                              </a>
                            ) : null}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex min-w-0 items-center gap-1.5">
                          <code
                            className="max-w-[18rem] truncate font-mono text-xs text-muted-foreground"
                            title={clientId}
                          >
                            {clientId}
                          </code>
                          <CopyAgentIdButton
                            itemId={item.id}
                            value={clientId}
                            label={source === "atrium_oauth" ? "client ID" : "agent ID"}
                          />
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
