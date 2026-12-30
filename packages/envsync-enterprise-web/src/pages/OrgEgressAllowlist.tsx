import { useEffect, useState } from "react";
import type { EgressHostResponse } from "@envsync-cloud/envsync-ts-sdk";
import { toast } from "sonner";
import { Globe, Plus, RefreshCw, Trash2 } from "lucide-react";

import { isEnterpriseUiEnabled } from "../api/client";
import { useAddEgressHost, useEgressAllowlist, useRemoveEgressHost } from "../api/ee-workloads";
import { EnterpriseDeleteDialog } from "../components/EnterpriseDeleteDialog";
import { EnterprisePageFrame } from "../components/EnterprisePageFrame";
import {
  consumePendingEgressHost,
  rememberPendingEgressHost,
  stepUpUrlFromEnterpriseError,
} from "../lib/step-up-error";
import { Badge } from "@shell/components/ui/badge";
import { Button } from "@shell/components/ui/button";
import { Input } from "@shell/components/ui/input";
import { Label } from "@shell/components/ui/label";
import { StepUpNotice } from "@shell/pages/AgentVault/StepUpNotice";
import { consumeStepUpCompleted } from "@shell/pages/AgentVault/step-up";

const EGRESS_RETURN_PATH = "/organisation/egress-allowlist";

/**
 * Organization egress allowlist for dynamic-secret and rotation dials.
 * Route: /organisation/egress-allowlist
 */
export default function OrgEgressAllowlist() {
  const enabled = isEnterpriseUiEnabled();
  const { data: hosts = [], isLoading, isError, error, refetch, isFetching } = useEgressAllowlist();
  const addHost = useAddEgressHost();
  const removeHost = useRemoveEgressHost();

  const [host, setHost] = useState("");
  const [stepUpUrl, setStepUpUrl] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EgressHostResponse | null>(null);

  const submitHost = async (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) {
      toast.error("Host is required.");
      return;
    }
    try {
      await addHost.mutateAsync({ host: trimmed });
      toast.success(`Allowlisted ${trimmed}.`);
      setHost("");
      setStepUpUrl(null);
    } catch (err) {
      const authorizeUrl = stepUpUrlFromEnterpriseError(err);
      if (authorizeUrl) {
        rememberPendingEgressHost(trimmed);
        setStepUpUrl(authorizeUrl);
        return;
      }
      toast.error(err instanceof Error ? err.message : "Failed to add host.");
    }
  };

  useEffect(() => {
    if (!enabled) return;
    if (!consumeStepUpCompleted()) return;
    const pending = consumePendingEgressHost();
    if (!pending) return;
    setHost(pending);
    void submitHost(pending);
    // Retry once after Atrium step-up returns to this page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  return (
    <EnterprisePageFrame
      title="Egress allowlist"
      description="Hosts this organization may dial for Postgres and MySQL dynamic secrets and for Postgres, MySQL, and MongoDB rotation. New engines fail at dial (EGRESS_HOST_BLOCKED) until the host is allowlisted. Adding a host uses the same step-up verification that unlocks Agent Vault."
      icon={<Globe className="size-7" />}
      enabled={enabled}
      isError={isError}
      error={error}
      actions={
        <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
          <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      }
    >
      {stepUpUrl ? (
        <StepUpNotice authorizeUrl={stepUpUrl} returnPath={EGRESS_RETURN_PATH} />
      ) : null}

      <form
        className="flex flex-col gap-3 rounded-xl border border-border bg-card/60 p-4 sm:flex-row sm:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          void submitHost(host);
        }}
      >
        <div className="min-w-0 flex-1 space-y-2">
          <Label htmlFor="egress-host">Host</Label>
          <Input
            id="egress-host"
            data-testid="egress-host-input"
            value={host}
            onChange={(event) => setHost(event.target.value)}
            placeholder="db.internal"
            autoComplete="off"
          />
        </div>
        <Button type="submit" size="sm" data-testid="egress-add-host" disabled={addHost.isPending}>
          <Plus className="size-4" />
          Add host
        </Button>
      </form>

      <div className="space-y-3">
        {hosts.length === 0 && !isLoading ? (
          <p className="text-sm text-muted-foreground">No allowlisted hosts yet.</p>
        ) : (
          hosts.map((item) => (
            <article
              key={item.id}
              className="flex items-center justify-between rounded-xl border border-border bg-card/60 p-4"
              data-testid={`egress-host-${item.id}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-medium text-foreground">{item.host}</h2>
                <Badge variant="outline">Allowlisted</Badge>
              </div>
              <Button variant="ghost" size="sm" aria-label={`Remove ${item.host}`} onClick={() => setDeleteTarget(item)}>
                <Trash2 className="size-4" />
              </Button>
            </article>
          ))
        )}
      </div>

      <EnterpriseDeleteDialog
        open={Boolean(deleteTarget)}
        title={`Remove ${deleteTarget?.host}?`}
        description="Postgres and MySQL engines that dial this host will fail with EGRESS_HOST_BLOCKED until it is allowlisted again."
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return;
          removeHost.mutate(deleteTarget.id, {
            onSuccess: () => {
              toast.success("Host removed.");
              setDeleteTarget(null);
            },
            onError: (err) => toast.error(err instanceof Error ? err.message : "Remove failed."),
          });
        }}
      />
    </EnterprisePageFrame>
  );
}
