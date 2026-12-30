import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DynamicSecretEngineResponse } from "@envsync-cloud/envsync-ts-sdk";
import { CreateDynamicSecretEngineRequest } from "@envsync-cloud/envsync-ts-sdk";
import { toast } from "sonner";
import { Database, Plus, RefreshCw, Trash2 } from "lucide-react";

import { getEnterpriseSDK, isEnterpriseUiEnabled } from "../api/client";
import {
  useCreateDynamicSecretEngine,
  useCreateDynamicSecretLease,
  useDeleteDynamicSecretEngine,
  useDynamicSecretEngines,
  useDynamicSecretLeases,
  useRevokeDynamicSecretLease,
  useUpdateDynamicSecretEngine,
} from "../api/ee-workloads";
import { EnterpriseDeleteDialog } from "../components/EnterpriseDeleteDialog";
import { EnterprisePageFrame } from "../components/EnterprisePageFrame";
import { Badge } from "@shell/components/ui/badge";
import { Button } from "@shell/components/ui/button";
import { confirmAction } from "@shell/components/ui/confirm";
import { Input } from "@shell/components/ui/input";
import { Label } from "@shell/components/ui/label";
import { Switch } from "@shell/components/ui/switch";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@shell/components/ui/sheet";

export default function OrgDynamicSecrets() {
  const enabled = isEnterpriseUiEnabled();
  const { data: engines = [], isLoading, isError, error, refetch, isFetching } = useDynamicSecretEngines();
  const createEngine = useCreateDynamicSecretEngine();
  const updateEngine = useUpdateDynamicSecretEngine();
  const deleteEngine = useDeleteDynamicSecretEngine();
  const createLease = useCreateDynamicSecretLease();
  const revokeLease = useRevokeDynamicSecretLease();

  const { data: apps = [] } = useQuery({
    queryKey: ["enterprise", "apps-for-dynamic-secrets"],
    queryFn: () => getEnterpriseSDK().applications.getApps(),
    enabled,
  });
  const { data: envTypesAll = [] } = useQuery({
    queryKey: ["enterprise", "env-types-for-dynamic-secrets"],
    queryFn: () => getEnterpriseSDK().environmentTypes.getEnvTypes(),
    enabled,
  });

  const [sheetOpen, setSheetOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DynamicSecretEngineResponse | null>(null);
  const [name, setName] = useState("");
  const [engineType, setEngineType] = useState<CreateDynamicSecretEngineRequest.engine_type>(
    CreateDynamicSecretEngineRequest.engine_type.POSTGRES,
  );
  const [host, setHost] = useState("");
  const [port, setPort] = useState("5432");
  const [database, setDatabase] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  const [leaseEngine, setLeaseEngine] = useState<DynamicSecretEngineResponse | null>(null);
  const [leaseAppId, setLeaseAppId] = useState("");
  const [leaseEnvTypeId, setLeaseEnvTypeId] = useState("");
  const [leaseKey, setLeaseKey] = useState("");
  const { data: leases = [] } = useDynamicSecretLeases(leaseEngine?.id);

  const envTypes = useMemo(
    () => envTypesAll.filter((envType) => envType.app_id === leaseAppId),
    [envTypesAll, leaseAppId],
  );
  const appName = useMemo(() => Object.fromEntries(apps.map((app) => [app.id, app.name])), [apps]);
  const activeLeases = useMemo(() => leases.filter((lease) => !lease.revoked_at), [leases]);

  const onCreate = async () => {
    if (!name.trim() || !host.trim() || !database.trim() || !username.trim() || !password) {
      toast.error("Name, host, database, and superuser credentials are required.");
      return;
    }
    try {
      await createEngine.mutateAsync({
        engine_type: engineType,
        name: name.trim(),
        enabled: true,
        config: {
          host: host.trim(),
          port: Number(port) || (engineType === "mysql" ? 3306 : 5432),
          database: database.trim(),
          superuser: { username: username.trim(), password },
        },
      });
      toast.success("Dynamic secret engine created.");
      setSheetOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create engine.");
    }
  };

  const onIssueLease = async () => {
    if (!leaseEngine || !leaseAppId || !leaseEnvTypeId || !leaseKey.trim()) {
      toast.error("Project, environment, and variable key are required.");
      return;
    }
    try {
      await createLease.mutateAsync({
        engineId: leaseEngine.id,
        app_id: leaseAppId,
        env_type_id: leaseEnvTypeId,
        variable_key: leaseKey.trim(),
      });
      toast.success("Lease issued.");
      setLeaseKey("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to issue lease.");
    }
  };

  return (
    <EnterprisePageFrame
      title="Dynamic secrets"
      description="Organization-wide Postgres and MySQL engines. Issue a short-lived credential into a project variable from here."
      icon={<Database className="size-7" />}
      enabled={enabled}
      isError={isError}
      error={error}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => setSheetOpen(true)} data-testid="create-dynamic-engine">
            <Plus className="size-4" />
            Add engine
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {engines.length === 0 && !isLoading ? (
          <p className="text-sm text-muted-foreground">No dynamic secret engines yet.</p>
        ) : (
          engines.map((engine) => (
            <article key={engine.id} className="rounded-xl border border-border bg-card/60 p-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-medium text-foreground">{engine.name}</h2>
                  <Badge variant="outline">{engine.engine_type}</Badge>
                  <Badge variant="outline">{engine.enabled ? "Enabled" : "Disabled"}</Badge>
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    aria-label={`Enable engine ${engine.name}`}
                    checked={engine.enabled}
                    onCheckedChange={(next) =>
                      updateEngine.mutate(
                        { id: engine.id, enabled: next },
                        {
                          onSuccess: () => toast.success(next ? "Engine enabled." : "Engine disabled."),
                          onError: (err) => toast.error(err instanceof Error ? err.message : "Update failed."),
                        },
                      )
                    }
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!engine.enabled}
                    onClick={() => {
                      setLeaseEngine(engine);
                      setLeaseAppId("");
                      setLeaseEnvTypeId("");
                      setLeaseKey("");
                    }}
                  >
                    Issue lease
                  </Button>
                  <Button variant="ghost" size="sm" aria-label={`Delete engine ${engine.name}`} onClick={() => setDeleteTarget(engine)}>
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              </div>
            </article>
          ))
        )}
      </div>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Add dynamic secret engine</SheetTitle>
            <SheetDescription>Only Postgres and MySQL are available.</SheetDescription>
          </SheetHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="dyn-name">Name</Label>
              <Input id="dyn-name" value={name} onChange={(event) => setName(event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="dyn-engine">Engine</Label>
              <select
                id="dyn-engine"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={engineType}
                onChange={(event) =>
                  setEngineType(event.target.value as CreateDynamicSecretEngineRequest.engine_type)
                }
              >
                <option value="postgres">PostgreSQL</option>
                <option value="mysql">MySQL</option>
              </select>
            </div>
            <Input aria-label="Host" placeholder="Host" value={host} onChange={(event) => setHost(event.target.value)} />
            <Input aria-label="Port" placeholder="Port" value={port} onChange={(event) => setPort(event.target.value)} />
            <Input aria-label="Database" placeholder="Database" value={database} onChange={(event) => setDatabase(event.target.value)} />
            <Input aria-label="Superuser" placeholder="Superuser" value={username} onChange={(event) => setUsername(event.target.value)} />
            <Input aria-label="Superuser password" type="password" placeholder="Superuser password" value={password} onChange={(event) => setPassword(event.target.value)} />
          </div>
          <SheetFooter>
            <Button onClick={() => void onCreate()} disabled={createEngine.isPending}>
              Create engine
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Sheet
        open={Boolean(leaseEngine)}
        onOpenChange={(open) => {
          if (!open) setLeaseEngine(null);
        }}
      >
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Issue lease</SheetTitle>
            <SheetDescription>
              Writes a short-lived credential into a variable in the selected project.
            </SheetDescription>
          </SheetHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="lease-app">Project</Label>
              <select
                id="lease-app"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={leaseAppId}
                onChange={(event) => {
                  setLeaseAppId(event.target.value);
                  setLeaseEnvTypeId("");
                }}
              >
                <option value="">Select project</option>
                {apps.map((app) => (
                  <option key={app.id} value={app.id}>
                    {app.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="lease-env">Environment</Label>
              <select
                id="lease-env"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={leaseEnvTypeId}
                onChange={(event) => setLeaseEnvTypeId(event.target.value)}
                disabled={!leaseAppId}
              >
                <option value="">Select environment</option>
                {envTypes.map((envType) => (
                  <option key={envType.id} value={envType.id}>
                    {envType.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="lease-key">Variable key</Label>
              <Input id="lease-key" value={leaseKey} onChange={(event) => setLeaseKey(event.target.value)} />
            </div>
            <Button onClick={() => void onIssueLease()} disabled={createLease.isPending}>
              Issue lease
            </Button>
            <div className="space-y-2">
              <h3 className="text-sm font-medium">Active leases</h3>
              {activeLeases.length === 0 ? (
                <p className="text-sm text-muted-foreground">None</p>
              ) : (
                activeLeases.map((lease) => (
                  <div key={lease.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                    <div>
                      <p className="font-mono text-xs">{lease.variable_key}</p>
                      <p className="text-xs text-muted-foreground">
                        {appName[lease.app_id] ?? lease.app_id}
                        {" · "}
                        Expires {new Date(lease.expires_at).toLocaleString()}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={async () => {
                        const confirmed = await confirmAction({
                          title: `Revoke the lease for ${lease.variable_key}?`,
                          description: "Anything that uses this username and password loses access right away.",
                          action: "Revoke lease",
                        });
                        if (!confirmed) return;
                        revokeLease.mutate(
                          { engineId: leaseEngine!.id, leaseId: lease.id },
                          {
                            onSuccess: () => toast.success("Lease revoked."),
                            onError: (err) => toast.error(err instanceof Error ? err.message : "Revoke failed."),
                          },
                        );
                      }}
                    >
                      Revoke
                    </Button>
                  </div>
                ))
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <EnterpriseDeleteDialog
        open={Boolean(deleteTarget)}
        title={`Delete engine ${deleteTarget?.name}?`}
        description="Existing leases stay until they expire or you revoke them."
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return;
          deleteEngine.mutate(deleteTarget.id, {
            onSuccess: () => {
              toast.success("Engine deleted.");
              setDeleteTarget(null);
            },
            onError: (err) => toast.error(err instanceof Error ? err.message : "Delete failed."),
          });
        }}
      />
    </EnterprisePageFrame>
  );
}
