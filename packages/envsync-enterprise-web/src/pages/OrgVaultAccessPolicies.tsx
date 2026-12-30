import { useState } from "react";
import type { VaultPolicyResponse } from "@envsync-cloud/envsync-ts-sdk";
import { CreateVaultPolicyRequest } from "@envsync-cloud/envsync-ts-sdk";
import { toast } from "sonner";
import { Plus, RefreshCw, Shield, Trash2 } from "lucide-react";

import { isEnterpriseUiEnabled } from "../api/client";
import {
  useCreateVaultAccessPolicy,
  useDeleteVaultAccessPolicy,
  useUpdateVaultAccessPolicy,
  useVaultAccessPolicies,
} from "../api/ee-workloads";
import { EnterpriseDeleteDialog } from "../components/EnterpriseDeleteDialog";
import { EnterprisePageFrame } from "../components/EnterprisePageFrame";
import { Badge } from "@shell/components/ui/badge";
import { Button } from "@shell/components/ui/button";
import { Input } from "@shell/components/ui/input";
import { Label } from "@shell/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@shell/components/ui/sheet";

const ACTIONS = [
  CreateVaultPolicyRequest.action.ISSUE,
  CreateVaultPolicyRequest.action.USE,
  CreateVaultPolicyRequest.action.REVOKE,
  CreateVaultPolicyRequest.action.ROTATE,
  CreateVaultPolicyRequest.action.INJECT,
] as const;

type PolicyAction = (typeof ACTIONS)[number];
type PolicyEffect = CreateVaultPolicyRequest.effect;

/**
 * Deny-by-default vault access policies for dynamic-secret engines.
 * Distinct from Agent Vault machine-identity policies.
 * Route: /organisation/vault-access-policies
 */
export default function OrgVaultAccessPolicies() {
  const enabled = isEnterpriseUiEnabled();
  const { data: policies = [], isLoading, isError, error, refetch, isFetching } = useVaultAccessPolicies();
  const createPolicy = useCreateVaultAccessPolicy();
  const updatePolicy = useUpdateVaultAccessPolicy();
  const deletePolicy = useDeleteVaultAccessPolicy();

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<VaultPolicyResponse | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VaultPolicyResponse | null>(null);
  const [subject, setSubject] = useState("");
  const [action, setAction] = useState<PolicyAction>(CreateVaultPolicyRequest.action.ISSUE);
  const [resource, setResource] = useState("");
  const [effect, setEffect] = useState<PolicyEffect>(CreateVaultPolicyRequest.effect.ALLOW);

  const openCreate = () => {
    setEditing(null);
    setSubject("");
    setAction(CreateVaultPolicyRequest.action.ISSUE);
    setResource("");
    setEffect(CreateVaultPolicyRequest.effect.ALLOW);
    setSheetOpen(true);
  };

  const openEdit = (policy: VaultPolicyResponse) => {
    setEditing(policy);
    setSubject(policy.subject);
    setAction(policy.action as PolicyAction);
    setResource(policy.resource);
    setEffect(policy.effect as PolicyEffect);
    setSheetOpen(true);
  };

  const onSave = async () => {
    if (!subject.trim() || !resource.trim()) {
      toast.error("Subject and resource are required.");
      return;
    }
    try {
      if (editing) {
        await updatePolicy.mutateAsync({
          policyId: editing.id,
          subject: subject.trim(),
          action,
          resource: resource.trim(),
          effect,
        });
        toast.success("Vault access policy updated.");
      } else {
        await createPolicy.mutateAsync({
          subject: subject.trim(),
          action,
          resource: resource.trim(),
          effect,
        });
        toast.success("Vault access policy created.");
      }
      setSheetOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save policy.");
    }
  };

  return (
    <EnterprisePageFrame
      title="Vault access policies"
      description="Deny-by-default rules for dynamic-secret engines (issue, use, revoke, rotate, inject). These are not Agent Vault machine-identity policies."
      icon={<Shield className="size-7" />}
      enabled={enabled}
      isError={isError}
      error={error}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={openCreate} data-testid="create-vault-access-policy">
            <Plus className="size-4" />
            Add policy
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {policies.length === 0 && !isLoading ? (
          <p className="text-sm text-muted-foreground">No vault access policies yet. Calls are denied until an allow row matches.</p>
        ) : (
          policies.map((policy) => (
            <article
              key={policy.id}
              className="flex flex-col gap-3 rounded-xl border border-border bg-card/60 p-4 md:flex-row md:items-center md:justify-between"
              data-testid={`vault-access-policy-${policy.id}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-medium text-foreground">{policy.subject}</h2>
                <Badge variant="outline">{policy.action}</Badge>
                <Badge variant="outline">{policy.resource}</Badge>
                <Badge variant={policy.effect === "deny" ? "destructive" : "outline"}>{policy.effect}</Badge>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => openEdit(policy)}>
                  Edit
                </Button>
                <Button variant="ghost" size="sm" aria-label={`Delete policy for ${policy.subject}`} onClick={() => setDeleteTarget(policy)}>
                  <Trash2 className="size-4" />
                </Button>
              </div>
            </article>
          ))
        )}
      </div>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{editing ? "Edit vault access policy" : "Add vault access policy"}</SheetTitle>
            <SheetDescription>
              Match a subject, action, and engine id exactly. A stored * matches nothing.
            </SheetDescription>
          </SheetHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="vap-subject">Subject</Label>
              <Input
                id="vap-subject"
                data-testid="vault-policy-subject"
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                placeholder="user or identity id"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="vap-action">Action</Label>
              <select
                id="vap-action"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={action}
                onChange={(event) => setAction(event.target.value as PolicyAction)}
              >
                {ACTIONS.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="vap-resource">Resource (engine id)</Label>
              <Input
                id="vap-resource"
                data-testid="vault-policy-resource"
                value={resource}
                onChange={(event) => setResource(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="vap-effect">Effect</Label>
              <select
                id="vap-effect"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={effect}
                onChange={(event) => setEffect(event.target.value as PolicyEffect)}
              >
                <option value={CreateVaultPolicyRequest.effect.ALLOW}>allow</option>
                <option value={CreateVaultPolicyRequest.effect.DENY}>deny</option>
              </select>
            </div>
          </div>
          <SheetFooter>
            <Button variant="outline" onClick={() => setSheetOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => void onSave()}
              disabled={createPolicy.isPending || updatePolicy.isPending}
              data-testid="vault-policy-save"
            >
              {editing ? "Save policy" : "Create policy"}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <EnterpriseDeleteDialog
        open={Boolean(deleteTarget)}
        title="Delete vault access policy?"
        description="The subject is denied again for this action and engine."
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return;
          deletePolicy.mutate(deleteTarget.id, {
            onSuccess: () => {
              toast.success("Policy deleted.");
              setDeleteTarget(null);
            },
            onError: (err) => toast.error(err instanceof Error ? err.message : "Delete failed."),
          });
        }}
      />
    </EnterprisePageFrame>
  );
}
