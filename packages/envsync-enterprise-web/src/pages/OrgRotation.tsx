import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { RotationPolicyResponse } from "@envsync-cloud/envsync-ts-sdk";
import { CreateRotationPolicyRequest } from "@envsync-cloud/envsync-ts-sdk";
import { toast } from "sonner";
import { Plus, RefreshCw, RotateCw, Trash2 } from "lucide-react";

import { getEnterpriseSDK, isEnterpriseUiEnabled } from "../api/client";
import {
  useCreateRotationPolicy,
  useDeleteRotationPolicy,
  useRotationPolicies,
  useTriggerRotation,
  useUpdateRotationPolicy,
} from "../api/ee-workloads";
import { EnterpriseDeleteDialog } from "../components/EnterpriseDeleteDialog";
import { EnterprisePageFrame } from "../components/EnterprisePageFrame";
import { Badge } from "@shell/components/ui/badge";
import { Button } from "@shell/components/ui/button";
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

const ENGINES = [
  { value: "postgres", label: "PostgreSQL", port: "5432" },
  { value: "mysql", label: "MySQL", port: "3306" },
  { value: "mongodb", label: "MongoDB", port: "27017" },
  { value: "aws-iam", label: "AWS IAM", port: "" },
] as const;

type EngineType = (typeof ENGINES)[number]["value"];

/**
 * Organization-wide secret rotation policies.
 * Route: /projects/rotation (Secret Management → All projects)
 */
export default function OrgRotation() {
  const enabled = isEnterpriseUiEnabled();
  const { data: policies = [], isLoading, isError, error, refetch, isFetching } = useRotationPolicies();
  const createPolicy = useCreateRotationPolicy();
  const updatePolicy = useUpdateRotationPolicy();
  const deletePolicy = useDeleteRotationPolicy();
  const triggerRotation = useTriggerRotation();

  const { data: apps = [] } = useQuery({
    queryKey: ["enterprise", "apps-for-rotation"],
    queryFn: () => getEnterpriseSDK().applications.getApps(),
    enabled,
  });
  const { data: envTypesAll = [] } = useQuery({
    queryKey: ["enterprise", "env-types-for-rotation"],
    queryFn: () => getEnterpriseSDK().environmentTypes.getEnvTypes(),
    enabled,
  });

  const [sheetOpen, setSheetOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<RotationPolicyResponse | null>(null);
  const [appId, setAppId] = useState("");
  const [engineType, setEngineType] = useState<EngineType>("postgres");
  const [envTypeId, setEnvTypeId] = useState("");
  const [variableKey, setVariableKey] = useState("");
  const [schedule, setSchedule] = useState("0 3 * * *");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("5432");
  const [database, setDatabase] = useState("");
  const [adminUser, setAdminUser] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [authDatabase, setAuthDatabase] = useState("admin");
  const [iamUser, setIamUser] = useState("");
  const [region, setRegion] = useState("us-east-1");
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");

  const envTypes = useMemo(
    () => envTypesAll.filter((envType) => envType.app_id === appId),
    [envTypesAll, appId],
  );
  const appName = useMemo(() => Object.fromEntries(apps.map((app) => [app.id, app.name])), [apps]);
  const envName = useMemo(
    () => Object.fromEntries(envTypesAll.map((envType) => [envType.id, envType.name])),
    [envTypesAll],
  );

  const connectionConfig = () => {
    if (engineType === "aws-iam") {
      return {
        iam_user: iamUser,
        region,
        access_key_id: accessKeyId,
        secret_access_key: secretAccessKey,
      };
    }
    if (engineType === "mongodb") {
      return {
        host,
        port: Number(port) || 27017,
        database,
        admin_user: adminUser,
        admin_password: adminPassword,
        auth_database: authDatabase.trim() || "admin",
      };
    }
    return {
      host,
      port: Number(port) || (engineType === "mysql" ? 3306 : 5432),
      database,
      admin_user: adminUser,
      admin_password: adminPassword,
    };
  };

  const onCreate = async () => {
    if (!appId || !envTypeId || !variableKey.trim()) {
      toast.error("Project, environment, and variable key are required.");
      return;
    }
    try {
      await createPolicy.mutateAsync({
        app_id: appId,
        env_type_id: envTypeId,
        variable_key: variableKey.trim(),
        engine_type: engineType as CreateRotationPolicyRequest.engine_type,
        schedule_cron: schedule.trim() || "0 3 * * *",
        enabled: true,
        connection_config: connectionConfig(),
      });
      toast.success("Rotation policy created.");
      setSheetOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create policy.");
    }
  };

  return (
    <EnterprisePageFrame
      title="Rotation"
      description="Rotate Postgres, MySQL, MongoDB, or AWS IAM credentials on a schedule. Hidden stub engines are not offered."
      icon={<RotateCw className="size-7" />}
      enabled={enabled}
      isError={isError}
      error={error}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => setSheetOpen(true)} data-testid="create-rotation-policy">
            <Plus className="size-4" />
            Add policy
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {policies.length === 0 && !isLoading ? (
          <p className="text-sm text-muted-foreground">No rotation policies yet.</p>
        ) : (
          policies.map((policy) => (
            <article
              key={policy.id}
              className="flex flex-col gap-3 rounded-xl border border-border bg-card/60 p-4 md:flex-row md:items-center md:justify-between"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-mono text-sm font-medium text-foreground">{policy.variable_key}</h2>
                  <Badge variant="outline">{policy.engine_type}</Badge>
                  <Badge variant="outline">{appName[policy.app_id] ?? policy.app_id}</Badge>
                  <Badge variant="outline">{envName[policy.env_type_id] ?? policy.env_type_id}</Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Cron {policy.schedule_cron}
                  {policy.next_rotation_at ? ` · next ${new Date(policy.next_rotation_at).toLocaleString()}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  aria-label={`Enable rotation policy ${policy.engine_type}, ${appName[policy.app_id] ?? policy.app_id}`}
                  checked={policy.enabled}
                  onCheckedChange={(next) =>
                    updatePolicy.mutate(
                      { id: policy.id, enabled: next },
                      {
                        onSuccess: () => toast.success(next ? "Policy enabled." : "Policy disabled."),
                        onError: (err) => toast.error(err instanceof Error ? err.message : "Update failed."),
                      },
                    )
                  }
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    triggerRotation.mutate(policy.id, {
                      onSuccess: () => toast.success("Rotation triggered."),
                      onError: (err) => toast.error(err instanceof Error ? err.message : "Rotate failed."),
                    })
                  }
                >
                  <RotateCw className="size-4" />
                  Rotate
                </Button>
                <Button variant="ghost" size="sm" aria-label={`Delete rotation policy ${policy.engine_type}, ${appName[policy.app_id] ?? policy.app_id}`} onClick={() => setDeleteTarget(policy)}>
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
            <SheetTitle>Add rotation policy</SheetTitle>
            <SheetDescription>Writes the new credential into the selected project variable.</SheetDescription>
          </SheetHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="rot-app">Project</Label>
              <select
                id="rot-app"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={appId}
                onChange={(event) => {
                  setAppId(event.target.value);
                  setEnvTypeId("");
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
              <Label htmlFor="rot-env">Environment</Label>
              <select
                id="rot-env"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={envTypeId}
                onChange={(event) => setEnvTypeId(event.target.value)}
                disabled={!appId}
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
              <Label htmlFor="rot-key">Variable key</Label>
              <Input id="rot-key" value={variableKey} onChange={(event) => setVariableKey(event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="rot-engine">Engine</Label>
              <select
                id="rot-engine"
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={engineType}
                onChange={(event) => {
                  const next = event.target.value as EngineType;
                  setEngineType(next);
                  const match = ENGINES.find((engine) => engine.value === next);
                  if (match?.port) setPort(match.port);
                }}
              >
                {ENGINES.map((engine) => (
                  <option key={engine.value} value={engine.value}>
                    {engine.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rot-cron">Schedule (cron)</Label>
              <Input id="rot-cron" value={schedule} onChange={(event) => setSchedule(event.target.value)} />
            </div>
            {engineType === "aws-iam" ? (
              <>
                <Input aria-label="IAM user" placeholder="IAM user" value={iamUser} onChange={(event) => setIamUser(event.target.value)} />
                <Input aria-label="Region" placeholder="Region" value={region} onChange={(event) => setRegion(event.target.value)} />
                <Input aria-label="Access key ID" placeholder="Access key ID" value={accessKeyId} onChange={(event) => setAccessKeyId(event.target.value)} />
                <Input aria-label="Secret access key" type="password" placeholder="Secret access key" value={secretAccessKey} onChange={(event) => setSecretAccessKey(event.target.value)} />
              </>
            ) : (
              <>
                <Input aria-label="Host" placeholder="Host" value={host} onChange={(event) => setHost(event.target.value)} />
                <Input aria-label="Port" placeholder="Port" value={port} onChange={(event) => setPort(event.target.value)} />
                <Input aria-label="Database" placeholder="Database" value={database} onChange={(event) => setDatabase(event.target.value)} />
                <Input aria-label="Admin user" placeholder="Admin user" value={adminUser} onChange={(event) => setAdminUser(event.target.value)} />
                <Input aria-label="Admin password" type="password" placeholder="Admin password" value={adminPassword} onChange={(event) => setAdminPassword(event.target.value)} />
                {engineType === "mongodb" ? (
                  <Input
                    aria-label="Auth database"
                    placeholder="Auth database"
                    value={authDatabase}
                    onChange={(event) => setAuthDatabase(event.target.value)}
                  />
                ) : null}
              </>
            )}
          </div>
          <SheetFooter>
            <Button onClick={() => void onCreate()} disabled={createPolicy.isPending}>
              Create policy
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <EnterpriseDeleteDialog
        open={Boolean(deleteTarget)}
        title="Delete rotation policy?"
        description={`${deleteTarget?.variable_key ?? "This policy"} will no longer rotate automatically.`}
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
