import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";

import { api, sdk } from "@/api";
import type { MachineIdentityPolicy } from "@/api/agent-vault.api";
import { Button } from "@/components/ui/button";
import { confirmAction } from "@/components/ui/confirm";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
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
import { orgAgentAccessPath } from "@/lib/app-routes";

import { StepUpNotice } from "./StepUpNotice";
import { stepUpUrlFromError } from "./step-up";

const ALL_ENVIRONMENTS_VALUE = "*";

interface PolicyEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  identityId: string | null;
  identityName: string;
  credential?: string | null;
  accessName?: string | null;
}

const DENY_BY_DEFAULT_DESCRIPTION =
  "Deny by default. Only the project, environment, path and action combinations listed here are allowed; everything else is denied and audited.";

/**
 * Token and DPoP broker identities are deny-by-default, matching OpenAPI and
 * `evaluatePolicies` (`no_policies`).
 */
export function policyDialogCopy(_input?: {
  credential?: string | null;
  accessName?: string | null;
  hasPolicies: boolean;
}): { description: string; empty: string } {
  return {
    description: DENY_BY_DEFAULT_DESCRIPTION,
    empty: "No policies — everything is denied.",
  };
}

/**
 * Deny-by-default policy editor. AC-3: pickers only — projects, environments
 * and existing secret paths; there is no free-text path form.
 */
export function PolicyEditorDialog({
  open,
  onOpenChange,
  identityId,
  identityName,
  credential,
  accessName,
}: PolicyEditorDialogProps) {
  const [projectId, setProjectId] = useState("");
  const [envId, setEnvId] = useState(ALL_ENVIRONMENTS_VALUE);
  const [path, setPath] = useState("");
  const [action, setAction] = useState<"read" | "inject">("inject");
  const [stepUpUrl, setStepUpUrl] = useState<string | null>(null);

  const projectsQuery = api.applications.allApplications({ enabled: open });
  const projects = projectsQuery.data;

  const projectEnvironmentsQuery = useQuery({
    queryKey: ["agent-vault-project-envs", projectId],
    queryFn: async () => {
      if (!projectId) return [] as { id: string; name: string }[];
      const app = await sdk.applications.getApp(projectId);
      return (app.env_types ?? []).map((envType) => ({ id: envType.id, name: envType.name }));
    },
    enabled: open && Boolean(projectId),
    staleTime: 5 * 60 * 1000,
  });

  const pathOptionsQuery = useQuery({
    queryKey: ["agent-vault-path-options", projectId, envId],
    queryFn: async () => {
      if (!projectId) return [] as string[];
      const envTypes = envId === ALL_ENVIRONMENTS_VALUE
        ? (projectEnvironmentsQuery.data ?? []).map((environment) => environment.id)
        : [envId];
      const keys = new Set<string>();
      for (const envTypeId of envTypes) {
        const [envVars, secrets] = await Promise.all([
          sdk.environmentVariables.getEnvs({ app_id: projectId, env_type_id: envTypeId }),
          sdk.secrets.getSecrets({ app_id: projectId, env_type_id: envTypeId }),
        ]);
        for (const item of [...envVars, ...secrets]) {
          if (item?.key) keys.add(`/${item.key}`);
        }
      }
      return [...keys].sort();
    },
    enabled: open && Boolean(projectId),
    staleTime: 60 * 1000,
  });

  const policiesQuery = api.agentVault.machineIdentityPolicies(identityId, { enabled: open });
  const policies: MachineIdentityPolicy[] = useMemo(
    () => policiesQuery.data ?? [],
    [policiesQuery.data],
  );
  const policiesPending = policiesQuery.isPending;
  const copy = policiesPending
    ? { description: "Loading access policies.", empty: "Loading policies…" }
    : policyDialogCopy({
        credential,
        accessName,
        hasPolicies: policies.length > 0,
      });

  const handleMutationError = (error: unknown) => {
    const url = stepUpUrlFromError(error);
    if (url) {
      setStepUpUrl(url);
      return;
    }
    toast.error(error instanceof Error ? error.message : "Policy change failed");
  };

  const upsertPolicy = api.agentVault.upsertMachinePolicy({
    onSuccess: () => {
      toast.success("Policy saved");
      setPath("");
      setStepUpUrl(null);
      policiesQuery.refetch();
    },
    onError: ({ error }) => handleMutationError(error),
  });

  const deletePolicy = api.agentVault.deleteMachinePolicy({
    onSuccess: () => {
      toast.success("Policy removed");
      policiesQuery.refetch();
    },
    onError: ({ error }) => handleMutationError(error),
  });

  const submit = () => {
    if (!identityId || !projectId || !path) return;
    upsertPolicy.mutate({
      identityId,
      project_id: projectId,
      env_id: envId,
      path_prefix: path,
      action,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" data-testid="policy-editor-dialog">
        <DialogHeader>
          <DialogTitle>Access policies — {identityName}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>

        {stepUpUrl ? <StepUpNotice authorizeUrl={stepUpUrl} returnPath={orgAgentAccessPath()} /> : null}

        <div className="grid gap-3 rounded-xl border border-border p-3 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="policy-editor-dialog-project">Project</Label>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger id="policy-editor-dialog-project" data-testid="policy-project-picker">
                <SelectValue placeholder="Pick a project" />
              </SelectTrigger>
              <SelectContent>
                {projects.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="policy-editor-dialog-environment">Environment</Label>
            <Select value={envId} onValueChange={setEnvId}>
              <SelectTrigger id="policy-editor-dialog-environment" data-testid="policy-env-picker">
                <SelectValue placeholder="Pick an environment" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_ENVIRONMENTS_VALUE}>All environments</SelectItem>
                {(projectEnvironmentsQuery.data ?? []).map((environment) => (
                  <SelectItem key={environment.id} value={environment.id}>
                    {environment.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="policy-editor-dialog-secrets-path">Secrets path</Label>
            <Select value={path} onValueChange={setPath}>
              <SelectTrigger id="policy-editor-dialog-secrets-path" data-testid="policy-path-picker">
                <SelectValue placeholder="Pick a path" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="/">Whole project (/)</SelectItem>
                {(pathOptionsQuery.data ?? []).map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Paths come from the project's existing variables and secrets. A policy covers the
              picked path and its children — never sibling paths.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="policy-editor-dialog-action">Action</Label>
            <Select value={action} onValueChange={(value) => setAction(value as "read" | "inject")}>
              <SelectTrigger id="policy-editor-dialog-action" data-testid="policy-action-picker">
                <SelectValue placeholder="Pick an action" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="inject">Inject (apply headers/query, value stays hidden)</SelectItem>
                <SelectItem value="read">Read (return the value)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex justify-end">
          <Button
            onClick={submit}
            disabled={upsertPolicy.isPending || !projectId || !path}
            data-testid="policy-add"
          >
            Save policy
          </Button>
        </div>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Project</TableHead>
              <TableHead>Environment</TableHead>
              <TableHead>Path</TableHead>
              <TableHead>Action</TableHead>
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {policies.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-muted-foreground">
                  {copy.empty}
                </TableCell>
              </TableRow>
            ) : (
              policies.map((policy) => (
                <TableRow key={policy.id} data-testid="policy-row">
                  <TableCell>{policy.project_id}</TableCell>
                  <TableCell>
                    {policy.env_id === ALL_ENVIRONMENTS_VALUE ? "All environments" : policy.env_id}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{policy.path_prefix}</TableCell>
                  <TableCell>{policy.action}</TableCell>
                  <TableCell>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Remove policy"
                      disabled={deletePolicy.isPending}
                      onClick={async () => {
                        if (!identityId) return;
                        const confirmed = await confirmAction({
                          title: "Remove this policy?",
                          description: `The ${policy.action} rule on ${policy.path_prefix} stops applying right away.`,
                          action: "Remove policy",
                        });
                        if (confirmed) deletePolicy.mutate({ identityId, policyId: policy.id });
                      }}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
