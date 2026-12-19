import { useEffect, useMemo, useState } from "react";
import { KeyRound, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { api } from "@/api";
import type { MachineIdentity } from "@/api/agent-vault.api";
import { PageShell } from "@/components/PageShell";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { PageError } from "@/components/ui/page-error";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAuthContext } from "@/contexts/auth";
import { orgAgentVaultPath } from "@/lib/app-routes";
import { formatDate } from "@/lib/utils";

import { CreateIdentityDialog } from "./CreateIdentityDialog";
import { PolicyEditorDialog } from "./PolicyEditorDialog";
import { RevealMachineTokenDialog } from "./RevealMachineTokenDialog";
import { StepUpNotice } from "./StepUpNotice";
import { consumeStepUpCompleted, stepUpUrlFromError } from "./step-up";

const ALL_FILTER_VALUE = "*";

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge
      variant="outline"
      className={
        status === "active"
          ? "border-border font-normal text-accent-ink"
          : "border-border font-normal text-muted-foreground"
      }
    >
      {status === "active" ? "Active" : "Revoked"}
    </Badge>
  );
}

export const AgentVault = () => {
  const { isLoading: isAuthLoading, isAuthenticated } = useAuthContext();
  const authEnabled = !isAuthLoading && isAuthenticated;

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [policyIdentity, setPolicyIdentity] = useState<MachineIdentity | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<MachineIdentity | null>(null);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [revealMode, setRevealMode] = useState<"created" | "rotated">("created");
  const [isRevealOpen, setIsRevealOpen] = useState(false);
  const [stepUpUrl, setStepUpUrl] = useState<string | null>(null);
  const [auditIdentity, setAuditIdentity] = useState<string>(ALL_FILTER_VALUE);
  const [auditAction, setAuditAction] = useState<string>(ALL_FILTER_VALUE);
  const [auditDecision, setAuditDecision] = useState<string>(ALL_FILTER_VALUE);

  useEffect(() => {
    if (consumeStepUpCompleted()) {
      toast.success("Step-up complete. You can create a machine identity for the next 5 minutes.");
    }
  }, []);

  const identitiesQuery = api.agentVault.machineIdentities({ enabled: authEnabled });
  const identities = useMemo(() => identitiesQuery.data ?? [], [identitiesQuery.data]);

  const auditFilters = {
    identity_id: auditIdentity === ALL_FILTER_VALUE ? undefined : auditIdentity,
    action: auditAction === ALL_FILTER_VALUE ? undefined : auditAction,
    decision: auditDecision === ALL_FILTER_VALUE ? undefined : auditDecision,
  };
  const auditQuery = api.agentVault.machineIdentityAudit(auditFilters, { enabled: authEnabled });
  const auditEntries = useMemo(() => auditQuery.data ?? [], [auditQuery.data]);

  const handleError = (error: unknown) => {
    const url = stepUpUrlFromError(error);
    if (url) {
      setStepUpUrl(url);
      return;
    }
    toast.error(error instanceof Error ? error.message : "Operation failed");
  };

  const rotateIdentity = api.agentVault.rotateMachineIdentity({
    onSuccess: ({ data }) => {
      setRevealedToken(data.token);
      setRevealMode("rotated");
      setIsRevealOpen(true);
      setStepUpUrl(null);
      toast.success("Machine token rotated");
    },
    onError: ({ error }) => handleError(error),
  });

  const revokeIdentity = api.agentVault.revokeMachineIdentity({
    onSuccess: () => {
      setPendingRevoke(null);
      setStepUpUrl(null);
      identitiesQuery.refetch();
      auditQuery.refetch();
      toast.success("Machine identity revoked");
    },
    onError: ({ error }) => handleError(error),
  });

  const isPageLoading = !authEnabled || identitiesQuery.isPending;

  if (identitiesQuery.error && identitiesQuery.error instanceof Error) {
    return (
      <PageError
        title="Failed to load machine identities"
        message={identitiesQuery.error.message}
        onRetry={() => identitiesQuery.refetch()}
      />
    );
  }

  return (
    <PageShell
      title="Agent Vault"
      description="Machine identities for agents and CI. Each use is audited."
      icon={ShieldCheck}
      isLoading={isPageLoading}
      stickyActions
      actions={
        <Button onClick={() => setIsCreateOpen(true)} data-testid="create-machine-identity">
          <Plus className="mr-2 size-4" />
          Create identity
        </Button>
      }
    >
      {stepUpUrl ? (
        <div className="mb-4">
          <StepUpNotice authorizeUrl={stepUpUrl} returnPath={orgAgentVaultPath()} />
        </div>
      ) : null}

      <Card className="border-border bg-card text-card-foreground">
        <CardHeader>
          <CardTitle className="text-base font-medium text-foreground">Identities</CardTitle>
        </CardHeader>
        <CardContent>
          {identities.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card/40 py-12 text-center">
              <ShieldCheck className="mx-auto mb-4 size-10 text-muted-foreground" />
              <h3 className="mb-2 text-base font-medium text-foreground">No identities</h3>
              <p className="mx-auto mb-6 max-w-md text-sm text-muted-foreground">
                Create an identity so an agent or CI job can call the inject API.
              </p>
              <Button onClick={() => setIsCreateOpen(true)}>
                <Plus className="mr-2 size-4" />
                Create identity
              </Button>
            </div>
          ) : (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Kind</TableHead>
            <TableHead>Client ID</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Token expires</TableHead>
            <TableHead>Created</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {identities.map((identity) => (
              <TableRow key={identity.id} data-testid="machine-identity-row">
                <TableCell className="font-medium">{identity.name}</TableCell>
                <TableCell>{identity.kind === "ci" ? "CI job" : "Agent"}</TableCell>
                <TableCell className="font-mono text-xs">{identity.client_id}</TableCell>
                <TableCell>
                  <StatusBadge status={identity.status} />
                </TableCell>
                <TableCell>{formatDate(identity.token_expires_at)}</TableCell>
                <TableCell>{formatDate(identity.created_at)}</TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setPolicyIdentity(identity)}
                      data-testid="manage-policies"
                    >
                      <ShieldCheck className="mr-1.5 size-3.5" />
                      Policies
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={identity.status !== "active" || rotateIdentity.isPending}
                      onClick={() => rotateIdentity.mutate(identity.id)}
                      data-testid="rotate-identity"
                    >
                      <RefreshCw className="mr-1.5 size-3.5" />
                      Rotate
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={identity.status !== "active"}
                      onClick={() => setPendingRevoke(identity)}
                      data-testid="revoke-identity"
                    >
                      <Trash2 className="mr-1.5 size-3.5" />
                      Revoke
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
        </TableBody>
      </Table>
          )}
        </CardContent>
      </Card>

      <Card className="border-border bg-card text-card-foreground">
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between sm:space-y-0">
          <CardTitle className="flex items-center gap-2 text-base font-medium text-foreground">
            <KeyRound className="size-4" />
            Audit log
          </CardTitle>
          <div className="flex flex-wrap gap-2">
            <Select value={auditIdentity} onValueChange={setAuditIdentity}>
              <SelectTrigger className="w-44" data-testid="audit-identity-filter">
                <SelectValue placeholder="Identity" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_FILTER_VALUE}>All identities</SelectItem>
                {identities.map((identity) => (
                  <SelectItem key={identity.id} value={identity.id}>
                    {identity.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={auditAction} onValueChange={setAuditAction}>
              <SelectTrigger className="w-44" data-testid="audit-action-filter">
                <SelectValue placeholder="Action" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_FILTER_VALUE}>All actions</SelectItem>
                <SelectItem value="machine_identity_inject">Inject</SelectItem>
                <SelectItem value="machine_identity_read">Read</SelectItem>
                <SelectItem value="machine_identity_created">Created</SelectItem>
                <SelectItem value="machine_identity_token_rotated">Rotated</SelectItem>
                <SelectItem value="machine_identity_revoked">Revoked</SelectItem>
                <SelectItem value="machine_identity_policy_changed">Policy change</SelectItem>
              </SelectContent>
            </Select>
            <Select value={auditDecision} onValueChange={setAuditDecision}>
              <SelectTrigger className="w-36" data-testid="audit-decision-filter">
                <SelectValue placeholder="Decision" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_FILTER_VALUE}>All decisions</SelectItem>
                <SelectItem value="allow">Allow</SelectItem>
                <SelectItem value="deny">Deny</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Time</TableHead>
              <TableHead>Client ID</TableHead>
              <TableHead>Project / Env</TableHead>
              <TableHead>Path</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Decision</TableHead>
              <TableHead>Reason</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {auditEntries.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-muted-foreground">
                  No audit entries yet.
                </TableCell>
              </TableRow>
            ) : (
              auditEntries.map((entry) => (
                <TableRow key={entry.id} data-testid="machine-audit-row">
                  <TableCell>{formatDate(entry.created_at)}</TableCell>
                  <TableCell className="font-mono text-xs">{entry.client_id}</TableCell>
                  <TableCell>
                    {entry.project_id || "—"}
                    {entry.env_id ? ` / ${entry.env_id}` : ""}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{entry.path || "—"}</TableCell>
                  <TableCell>{entry.action.replace("machine_identity_", "")}</TableCell>
                  <TableCell>
                    <Badge
                      variant="outline"
                      className={
                        entry.decision === "allow"
                          ? "border-border font-normal text-accent-ink"
                          : "border-border font-normal text-red-400"
                      }
                    >
                      {entry.decision}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{entry.reason}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        </CardContent>
      </Card>

      <CreateIdentityDialog
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        onCreated={(token) => {
          setRevealedToken(token);
          setRevealMode("created");
          setIsRevealOpen(true);
          identitiesQuery.refetch();
          auditQuery.refetch();
        }}
      />

      <RevealMachineTokenDialog
        open={isRevealOpen}
        onOpenChange={(open) => {
          setIsRevealOpen(open);
          if (!open) setRevealedToken(null);
        }}
        token={revealedToken}
        mode={revealMode}
      />

      <PolicyEditorDialog
        open={Boolean(policyIdentity)}
        onOpenChange={(open) => {
          if (!open) {
            setPolicyIdentity(null);
            auditQuery.refetch();
          }
        }}
        identityId={policyIdentity?.id ?? null}
        identityName={policyIdentity?.name ?? ""}
      />

      <AlertDialog
        open={Boolean(pendingRevoke)}
        onOpenChange={(open) => !open && setPendingRevoke(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke {pendingRevoke?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The identity's token stops working immediately and cannot be restored. This needs an
              Atrium step-up re-login and is written to the audit log.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => pendingRevoke && revokeIdentity.mutate(pendingRevoke.id)}
              data-testid="confirm-revoke"
            >
              Revoke identity
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
};

export default AgentVault;
