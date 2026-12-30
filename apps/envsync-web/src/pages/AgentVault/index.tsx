import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { ArrowLeft, Copy, KeyRound, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { api, sdk } from "@/api";
import type { AccessGroup, AccessGroupIntegration, MachineIdentity } from "@/api/agent-vault.api";
import { ConnectorLogo } from "@/components/ConnectorLogo";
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
import { confirmAction } from "@/components/ui/confirm";
import { Label } from "@/components/ui/label";
import { PageError } from "@/components/ui/page-error";
import { Switch } from "@/components/ui/switch";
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
import { useCopy } from "@/hooks/useClipboard";
import { orgAgentAccessPath } from "@/lib/app-routes";
import { formatDate } from "@/lib/utils";

import { AddConnectorDialog } from "./AddConnectorDialog";
import { EditConnectorLogoDialog } from "./EditConnectorLogoDialog";
import {
  connectorConnectionLabel,
  connectorNeedsAuthorization,
  connectorOAuthCallbackUrl,
  storeConnectorOAuthReturn,
} from "./connector-oauth";
import { CreateAccessGroupDialog } from "./CreateAccessGroupDialog";
import { CreateIdentityDialog } from "./CreateIdentityDialog";
import { PolicyEditorDialog } from "./PolicyEditorDialog";
import { RevealMachineTokenDialog } from "./RevealMachineTokenDialog";
import { StepUpNotice } from "./StepUpNotice";
import {
  BROKER_AGENT_COMMAND,
  BROKER_AGENT_PROXY_COMMAND,
  brokerProxyCommand,
  brokerRunCommand,
} from "./broker-command";
import { consumeStepUpCompleted, stepUpUrlFromError } from "./step-up";

const ALL_FILTER_VALUE = "*";
const NO_PROJECT = "__none__";
const NO_ENV = "__none__";

export { BROKER_AGENT_COMMAND, BROKER_AGENT_PROXY_COMMAND };

export function BrokerLaunchCard({ groupName }: { groupName: string }) {
  const copy = useCopy({
    onSuccess: () => toast.success("Broker command copied"),
  });
  const runCommand = groupName.trim() ? brokerRunCommand(groupName) : BROKER_AGENT_COMMAND;
  const proxyCommand = groupName.trim() ? brokerProxyCommand(groupName) : BROKER_AGENT_PROXY_COMMAND;

  return (
    <Card className="border-border bg-card text-card-foreground" data-testid="broker-launch-card">
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base font-medium text-foreground">Launch command</CardTitle>
        <Button
          size="sm"
          variant="outline"
          data-testid="copy-broker-proxy-command"
          onClick={() => copy.mutate(proxyCommand)}
        >
          <Copy className="mr-1.5 size-3.5" />
          Copy proxy command
        </Button>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p className="text-muted-foreground">Sign in with `envsync auth login` first. No bearer secret is minted here.</p>
        <pre className="overflow-x-auto rounded-xl border border-border bg-muted/40 p-3 font-mono text-xs">
          {runCommand}
        </pre>
        <pre
          className="overflow-x-auto rounded-xl border border-border bg-muted/40 p-3 font-mono text-xs"
          data-testid="broker-proxy-command"
        >
          {proxyCommand}
        </pre>
      </CardContent>
    </Card>
  );
}

export const AgentVault = () => {
  const { isLoading: isAuthLoading, isAuthenticated } = useAuthContext();
  const authEnabled = !isAuthLoading && isAuthenticated;
  const [searchParams] = useSearchParams();

  const [createOpen, setCreateOpen] = useState(false);
  const [connectorOpen, setConnectorOpen] = useState(false);
  const [selectedName, setSelectedName] = useState<string | null>(() => searchParams.get("group"));
  const [pendingDelete, setPendingDelete] = useState<AccessGroup | null>(null);
  const [pendingRemoveIntegration, setPendingRemoveIntegration] = useState<string | null>(null);
  const [pendingLogo, setPendingLogo] = useState<AccessGroupIntegration | null>(null);
  const [stepUpUrl, setStepUpUrl] = useState<string | null>(null);
  const [createProjectId, setCreateProjectId] = useState<string | null>(null);
  const [stampProjectId, setStampProjectId] = useState<string>(NO_PROJECT);
  const [stampEnvId, setStampEnvId] = useState<string>(NO_ENV);
  const [stampStepUp, setStampStepUp] = useState(false);
  const [auditIdentity, setAuditIdentity] = useState<string>(ALL_FILTER_VALUE);
  const [auditAction, setAuditAction] = useState<string>(ALL_FILTER_VALUE);
  const [auditDecision, setAuditDecision] = useState<string>(ALL_FILTER_VALUE);
  const [createIdentityOpen, setCreateIdentityOpen] = useState(false);
  const [policyIdentity, setPolicyIdentity] = useState<MachineIdentity | null>(null);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [revealMode, setRevealMode] = useState<"created" | "rotated">("created");

  useEffect(() => {
    if (consumeStepUpCompleted()) {
      toast.success("Step-up complete.");
    }
  }, []);

  const groupsQuery = api.agentVault.accessGroups({ enabled: authEnabled });
  const groups = useMemo(() => groupsQuery.data ?? [], [groupsQuery.data]);
  const selected = groups.find((group) => group.name === selectedName) ?? null;
  const detailQuery = api.agentVault.accessGroup(selectedName, {
    enabled: authEnabled && Boolean(selectedName),
  });
  const detail = detailQuery.data ?? selected;

  const projectsQuery = api.applications.allApplications({ enabled: authEnabled });
  const projects = projectsQuery.data ?? [];

  const createEnvsQuery = useQuery({
    queryKey: ["access-group-create-envs", createProjectId],
    queryFn: async () => {
      if (!createProjectId) return [] as { id: string; name: string }[];
      const app = await sdk.applications.getApp(createProjectId);
      return (app.env_types ?? []).map((envType) => ({ id: envType.id, name: envType.name }));
    },
    enabled: Boolean(createProjectId),
    staleTime: 5 * 60 * 1000,
  });

  const stampProject = stampProjectId === NO_PROJECT ? null : stampProjectId;
  const stampEnvsQuery = useQuery({
    queryKey: ["access-group-stamp-envs", stampProject],
    queryFn: async () => {
      if (!stampProject) return [] as { id: string; name: string }[];
      const app = await sdk.applications.getApp(stampProject);
      return (app.env_types ?? []).map((envType) => ({ id: envType.id, name: envType.name }));
    },
    enabled: Boolean(stampProject),
    staleTime: 5 * 60 * 1000,
  });

  useEffect(() => {
    if (!detail) return;
    setStampProjectId(detail.app_id ?? NO_PROJECT);
    setStampEnvId(detail.env_type_id ?? NO_ENV);
    setStampStepUp(detail.step_up_required === true);
  }, [detail?.id, detail?.app_id, detail?.env_type_id, detail?.step_up_required]);

  const auditFilters = {
    identity_id: auditIdentity === ALL_FILTER_VALUE ? undefined : auditIdentity,
    action: auditAction === ALL_FILTER_VALUE ? undefined : auditAction,
    decision: auditDecision === ALL_FILTER_VALUE ? undefined : auditDecision,
  };
  const auditQuery = api.agentVault.machineIdentityAudit(auditFilters, { enabled: authEnabled });
  const auditEntries = useMemo(() => auditQuery.data ?? [], [auditQuery.data]);
  const identitiesQuery = api.agentVault.machineIdentities({ enabled: authEnabled && !selectedName });
  const identities = useMemo(() => identitiesQuery.data ?? [], [identitiesQuery.data]);

  const handleError = (error: unknown) => {
    const url = stepUpUrlFromError(error);
    if (url) {
      setStepUpUrl(url);
      return;
    }
    toast.error(error instanceof Error ? error.message : "Operation failed");
  };

  const refreshGroups = () => {
    groupsQuery.refetch();
    if (selectedName) detailQuery.refetch();
  };

  const createGroup = api.agentVault.createAccessGroup({
    onSuccess: ({ data }) => {
      setCreateOpen(false);
      setCreateProjectId(null);
      setStepUpUrl(null);
      setSelectedName(data.name);
      groupsQuery.refetch();
      toast.success("Access Group created");
    },
    onError: ({ error }) => handleError(error),
  });

  const updateGroup = api.agentVault.updateAccessGroup({
    onSuccess: () => {
      setStepUpUrl(null);
      refreshGroups();
      toast.success("Project access saved");
    },
    onError: ({ error }) => handleError(error),
  });

  const deleteGroup = api.agentVault.deleteAccessGroup({
    onSuccess: () => {
      setPendingDelete(null);
      setSelectedName(null);
      setStepUpUrl(null);
      groupsQuery.refetch();
      toast.success("Access Group deleted");
    },
    onError: ({ error }) => handleError(error),
  });

  const addConnector = api.agentVault.addAccessGroupIntegration({
    onSuccess: () => {
      setConnectorOpen(false);
      setStepUpUrl(null);
      refreshGroups();
      toast.success("Connector attached");
    },
    onError: ({ error }) => handleError(error),
  });

  const startOAuth = api.agentVault.startAccessGroupOAuth({
    onSuccess: ({ data, variables }) => {
      setStepUpUrl(null);
      storeConnectorOAuthReturn(data.state, variables.groupName, variables.integrationId);
      window.location.assign(data.authorize_url);
    },
    onError: ({ error }) => handleError(error),
  });

  const updateConnector = api.agentVault.updateAccessGroupIntegration({
    onSuccess: ({ variables }) => {
      setPendingLogo((current) => (current?.id === variables.integrationId ? null : current));
      refreshGroups();
      toast.success("Connector logo saved");
    },
    onError: ({ error }) => handleError(error),
  });

  const removeConnector = api.agentVault.deleteAccessGroupIntegration({
    onSuccess: () => {
      setPendingRemoveIntegration(null);
      refreshGroups();
      toast.success("Connector removed");
    },
    onError: ({ error }) => handleError(error),
  });

  const rotateIdentity = api.agentVault.rotateMachineIdentity({
    onSuccess: ({ data }) => {
      setRevealMode("rotated");
      setRevealedToken(data.token);
      setStepUpUrl(null);
      identitiesQuery.refetch();
      toast.success("Machine token rotated");
    },
    onError: ({ error }) => handleError(error),
  });

  const revokeIdentity = api.agentVault.revokeMachineIdentity({
    onSuccess: () => {
      setStepUpUrl(null);
      identitiesQuery.refetch();
      toast.success("Machine identity revoked");
    },
    onError: ({ error }) => handleError(error),
  });

  const isPageLoading = !authEnabled || groupsQuery.isPending;

  if (groupsQuery.error && groupsQuery.error instanceof Error) {
    return (
      <PageError
        title="Failed to load Access Groups"
        message={groupsQuery.error.message}
        onRetry={() => groupsQuery.refetch()}
      />
    );
  }

  const projectName = (id: string | null) =>
    (id && projects.find((project) => project.id === id)?.name) || id || "—";
  const envName = (id: string | null) =>
    (id && (stampEnvsQuery.data ?? []).find((environment) => environment.id === id)?.name) || id || "—";

  return (
    <PageShell
      title="Agent Access"
      description="Access Groups scope the CLI broker to named connectors and optional project keys."
      icon={ShieldCheck}
      isLoading={isPageLoading}
      stickyActions
      actions={
        selectedName ? (
          <Button variant="outline" onClick={() => setSelectedName(null)} data-testid="back-to-access-groups">
            <ArrowLeft className="mr-1.5 size-3.5" />
            All groups
          </Button>
        ) : (
          <Button onClick={() => setCreateOpen(true)} data-testid="create-access-group">
            <Plus className="mr-1.5 size-3.5" />
            Create Access Group
          </Button>
        )
      }
    >
      {stepUpUrl ? (
        <div className="mb-4">
          <StepUpNotice authorizeUrl={stepUpUrl} returnPath={orgAgentAccessPath()} />
        </div>
      ) : null}

      {detail && selectedName ? (
        <div className="space-y-6" data-testid="access-group-detail">
          <Card className="border-border bg-card text-card-foreground">
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <div>
                <CardTitle className="text-base font-medium text-foreground" data-testid="access-group-detail-name">
                  {detail.name}
                </CardTitle>
                <p className="mt-1 text-sm text-muted-foreground">
                  {detail.integrations.length} connector{detail.integrations.length === 1 ? "" : "s"}
                  {detail.app_id ? ` · ${projectName(detail.app_id)}` : " · no project stamp"}
                  {detail.env_type_id ? ` / ${envName(detail.env_type_id)}` : ""}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                data-testid="delete-access-group"
                onClick={() => setPendingDelete(detail)}
              >
                <Trash2 className="mr-1.5 size-3.5" />
                Delete
              </Button>
            </CardHeader>
          </Card>

          <BrokerLaunchCard groupName={detail.name} />

          <Card className="border-border bg-card text-card-foreground">
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base font-medium text-foreground">Connectors</CardTitle>
              <Button size="sm" onClick={() => setConnectorOpen(true)} data-testid="add-connector">
                <Plus className="mr-1.5 size-3.5" />
                Attach connector
              </Button>
            </CardHeader>
            <CardContent>
              {detail.integrations.length === 0 ? (
                <p className="text-sm text-muted-foreground">No connectors yet. Attach a pre-built or custom connector.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Kind</TableHead>
                      <TableHead>Host</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {detail.integrations.map((integration) => (
                      <TableRow key={integration.id} data-testid="access-group-connector">
                        <TableCell className="font-medium">
                          <div className="flex items-center gap-2">
                            <ConnectorLogo name={integration.name} logoUrl={integration.logo_url} size="sm" />
                            <span>{integration.name}</span>
                          </div>
                        </TableCell>
                        <TableCell>{integration.kind}</TableCell>
                        <TableCell className="font-mono text-xs">{integration.host}</TableCell>
                        <TableCell data-testid="connector-status">{connectorConnectionLabel(integration.status)}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              data-testid="edit-connector-logo"
                              onClick={() => setPendingLogo(integration)}
                            >
                              Logo
                            </Button>
                            {connectorNeedsAuthorization(integration.status) ? (
                              <Button
                                size="sm"
                                variant="outline"
                                data-testid="authorize-connector"
                                disabled={startOAuth.isPending}
                                onClick={() =>
                                  startOAuth.mutate({
                                    groupName: detail.name,
                                    integrationId: integration.id,
                                    redirect_uri: connectorOAuthCallbackUrl(),
                                  })
                                }
                              >
                                <KeyRound className="mr-1.5 size-3.5" />
                                Authorize
                              </Button>
                            ) : null}
                            <Button
                              size="sm"
                              variant="outline"
                              data-testid="remove-connector"
                              onClick={() => setPendingRemoveIntegration(integration.id)}
                            >
                              Remove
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
            <CardHeader>
              <CardTitle className="text-base font-medium text-foreground">Project access</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
                <Select
                  value={stampProjectId}
                  onValueChange={(value) => {
                    setStampProjectId(value);
                    setStampEnvId(NO_ENV);
                  }}
                >
                  <SelectTrigger aria-label="Project" data-testid="stamp-project">
                    <SelectValue placeholder="No project" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_PROJECT}>No project</SelectItem>
                    {projects.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        {project.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={stampEnvId}
                  onValueChange={setStampEnvId}
                  disabled={stampProjectId === NO_PROJECT}
                >
                  <SelectTrigger aria-label="Environment" data-testid="stamp-environment">
                    <SelectValue placeholder="No environment" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_ENV}>No environment</SelectItem>
                    {(stampEnvsQuery.data ?? []).map((environment) => (
                      <SelectItem key={environment.id} value={environment.id}>
                        {environment.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  data-testid="save-project-access"
                  disabled={updateGroup.isPending}
                  onClick={() =>
                    updateGroup.mutate({
                      name: detail.name,
                      app_id: stampProjectId === NO_PROJECT ? null : stampProjectId,
                      env_type_id: stampEnvId === NO_ENV ? null : stampEnvId,
                      step_up_required: stampStepUp,
                    })
                  }
                >
                  Save
                </Button>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-border px-3 py-2">
                <Label htmlFor="stamp-step-up">Require step-up to inject</Label>
                <Switch
                  id="stamp-step-up"
                  data-testid="stamp-step-up"
                  checked={stampStepUp}
                  onCheckedChange={(checked) => setStampStepUp(checked === true)}
                />
              </div>
            </CardContent>
          </Card>

          <Card className="border-border bg-card text-card-foreground">
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base font-medium text-foreground">Live brokers</CardTitle>
              <button
                type="button"
                className="text-sm text-accent-ink"
                onClick={() => setSelectedName(null)}
              >
                View audit
              </button>
            </CardHeader>
            <CardContent>
              {detailQuery.isPending ? (
                <p className="text-sm text-muted-foreground">Loading live brokers…</p>
              ) : detailQuery.isError ? (
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">Could not load live brokers.</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-testid="retry-live-brokers"
                    onClick={() => detailQuery.refetch()}
                  >
                    Retry
                  </Button>
                </div>
              ) : (detailQuery.data?.live_brokers ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No live 15-minute brokers. Run the launch command after `envsync auth login`.
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Device</TableHead>
                      <TableHead>Expires</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(detailQuery.data?.live_brokers ?? []).map((broker) => (
                      <TableRow key={broker.id} data-testid="live-broker-row">
                        <TableCell>{broker.name}</TableCell>
                        <TableCell className="font-mono text-xs">{broker.device_key_hint || "—"}</TableCell>
                        <TableCell>{formatDate(broker.token_expires_at)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      ) : (
        <Card className="border-border bg-card text-card-foreground" data-testid="access-groups-list">
          <CardHeader>
            <CardTitle className="text-base font-medium text-foreground">Access Groups</CardTitle>
          </CardHeader>
          <CardContent>
            {groups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-card/40 py-12 text-center">
                <ShieldCheck className="mx-auto mb-4 size-10 text-muted-foreground" />
                <h3 className="mb-2 text-base font-medium text-foreground">No Access Groups</h3>
                <p className="mx-auto mb-4 max-w-md text-sm text-muted-foreground" data-testid="agent-vault-empty">
                  Create an Access Group, attach connectors, then run the broker. Each session lasts 15 minutes.
                </p>
                <div className="mx-auto mb-6 max-w-xl space-y-2 text-left">
                  <pre className="overflow-x-auto rounded-xl border border-border bg-muted/40 p-3 font-mono text-xs">
                    {BROKER_AGENT_COMMAND}
                  </pre>
                  <pre className="overflow-x-auto rounded-xl border border-border bg-muted/40 p-3 font-mono text-xs">
                    {BROKER_AGENT_PROXY_COMMAND}
                  </pre>
                </div>
                <Button onClick={() => setCreateOpen(true)} data-testid="create-access-group-empty">
                  <Plus className="mr-1.5 size-3.5" />
                  Create Access Group
                </Button>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Connectors</TableHead>
                    <TableHead>Project</TableHead>
                    <TableHead>Live brokers</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {groups.map((group) => (
                    <TableRow
                      key={group.id}
                      data-testid="access-group-row"
                      className="cursor-pointer"
                      onClick={() => setSelectedName(group.name)}
                    >
                      <TableCell className="font-medium">
                        <button
                          type="button"
                          className="text-left font-medium underline-offset-2 hover:underline"
                          data-testid="access-group-open"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedName(group.name);
                          }}
                        >
                          {group.name}
                        </button>
                      </TableCell>
                      <TableCell>{group.integrations.length}</TableCell>
                      <TableCell>
                        {group.app_id ? projectName(group.app_id) : "—"}
                        {group.env_type_id ? ` / ${group.env_type_id}` : ""}
                      </TableCell>
                      <TableCell>{group.live_broker_count ?? 0}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {!selectedName ? (
        <Card className="border-border bg-card text-card-foreground" data-testid="machine-identities">
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle className="text-base font-medium text-foreground">Machine identities</CardTitle>
              <p className="mt-1 text-sm text-muted-foreground">
                Create, rotate, and reveal device-bound tokens. Access is deny by default until you add a policy.
              </p>
            </div>
            <Button onClick={() => setCreateIdentityOpen(true)} data-testid="create-machine-identity">
              <Plus className="mr-1.5 size-3.5" />
              Create identity
            </Button>
          </CardHeader>
          <CardContent>
            {identities.length === 0 ? (
              <p className="text-sm text-muted-foreground" data-testid="machine-identities-empty">
                No machine identities yet.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Kind</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Expires</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {identities.map((identity) => (
                    <TableRow key={identity.id} data-testid="machine-identity-row">
                      <TableCell className="font-medium">{identity.name}</TableCell>
                      <TableCell>{identity.kind}</TableCell>
                      <TableCell>{identity.status}</TableCell>
                      <TableCell>{formatDate(identity.token_expires_at)}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            data-testid="edit-machine-policy"
                            onClick={() => setPolicyIdentity(identity)}
                          >
                            Policies
                          </Button>
                          {identity.status === "active" ? (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                data-testid="rotate-machine-identity"
                                disabled={rotateIdentity.isPending}
                                onClick={() => rotateIdentity.mutate(identity.id)}
                              >
                                Rotate
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                data-testid="revoke-machine-identity"
                                disabled={revokeIdentity.isPending}
                                onClick={async () => {
                                  const confirmed = await confirmAction({
                                    title: `Revoke ${identity.name}?`,
                                    description: "Its token stops working right away, and this can't be undone.",
                                    action: "Revoke identity",
                                  });
                                  if (confirmed) revokeIdentity.mutate(identity.id);
                                }}
                              >
                                Revoke
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : null}

      {!selectedName ? (
        <Card className="border-border bg-card text-card-foreground" id="agent-access-audit">
          <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between sm:space-y-0">
            <CardTitle className="flex items-center gap-2 text-base font-medium text-foreground">
              <KeyRound className="size-4" />
              Audit log
            </CardTitle>
            <div className="flex flex-wrap gap-2">
              <Select value={auditIdentity} onValueChange={setAuditIdentity}>
                <SelectTrigger aria-label="Identity" className="w-44" data-testid="audit-identity-filter">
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
                <SelectTrigger aria-label="Action" className="w-44" data-testid="audit-action-filter">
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
                <SelectTrigger aria-label="Decision" className="w-36" data-testid="audit-decision-filter">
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
      ) : null}

      {createIdentityOpen ? (
        <CreateIdentityDialog
          open
          onOpenChange={setCreateIdentityOpen}
          onCreated={(token) => {
            setRevealMode("created");
            setRevealedToken(token);
            identitiesQuery.refetch();
          }}
        />
      ) : null}

      {policyIdentity ? (
        <PolicyEditorDialog
          open
          onOpenChange={(open) => !open && setPolicyIdentity(null)}
          identityId={policyIdentity.id}
          identityName={policyIdentity.name}
          credential={policyIdentity.credential}
          accessName={policyIdentity.access_name}
        />
      ) : null}

      {revealedToken ? (
        <RevealMachineTokenDialog
          open
          onOpenChange={(open) => {
            if (!open) setRevealedToken(null);
          }}
          token={revealedToken}
          mode={revealMode}
        />
      ) : null}

      {createOpen ? (
        <CreateAccessGroupDialog
          open
          onOpenChange={setCreateOpen}
          projects={projects}
          environments={createEnvsQuery.data ?? []}
          onProjectChange={setCreateProjectId}
          isSubmitting={createGroup.isPending}
          onSubmit={(form) => createGroup.mutate(form)}
        />
      ) : null}

      {detail && connectorOpen ? (
        <AddConnectorDialog
          open
          onOpenChange={setConnectorOpen}
          groupName={detail.name}
          isSubmitting={addConnector.isPending}
          onSubmit={(input) => addConnector.mutate(input)}
        />
      ) : null}

      {detail && pendingLogo ? (
        <EditConnectorLogoDialog
          open
          onOpenChange={(open) => !open && setPendingLogo(null)}
          name={pendingLogo.name}
          logoUrl={pendingLogo.logo_url ?? null}
          isSubmitting={updateConnector.isPending}
          onSave={(next) =>
            updateConnector.mutate({
              groupName: detail.name,
              integrationId: pendingLogo.id,
              logo_url: next,
            })
          }
        />
      ) : null}

      <AlertDialog open={Boolean(pendingDelete)} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {pendingDelete?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Connectors on this group are removed. Live brokers for this name then fail closed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              data-testid="confirm-delete-access-group"
              onClick={() =>
                pendingDelete && deleteGroup.mutate({ name: pendingDelete.name, id: pendingDelete.id })
              }
            >
              Delete group
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(pendingRemoveIntegration)}
        onOpenChange={(open) => !open && setPendingRemoveIntegration(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this connector?</AlertDialogTitle>
            <AlertDialogDescription>
              Injects to this host on the group will no longer match.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              data-testid="confirm-remove-connector"
              onClick={() =>
                detail &&
                pendingRemoveIntegration &&
                removeConnector.mutate({ groupName: detail.name, integrationId: pendingRemoveIntegration })
              }
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
};

export default AgentVault;
