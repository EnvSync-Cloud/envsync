import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { LockKeyhole, RefreshCw, ShieldCheck } from "lucide-react";

import {
  useAttachOrgKms,
  useCommitOrgKmsConfig,
  useDetachOrgKms,
  useManagementSystemStatus,
  useOrgKmsApps,
  useOrgKmsConfig,
  useOrgKmsJob,
  useCommitOrgKmsCredential,
  usePreviewOrgKmsConfig,
  usePreviewOrgKmsCredential,
  useRotateOrgKmsKek,
  useVerifyOrgKms,
  type KmsConfigEditBody,
  type KmsConfigPreview,
  type KmsCredentialEditBody,
  type KmsCredentialPreview,
  type KmsRollbackResult,
} from "../api/hooks";
import { EnterpriseApiError, isEnterpriseUiEnabled } from "../api/client";
import { ConfigEdit, type ConfigEditPhase } from "../components/kms-edit/ConfigEdit";
import { CredentialEdit, type CredentialDraft, type CredentialEditPhase } from "../components/kms-edit/CredentialEdit";
import { KmsHistoryControl } from "../components/kms-edit/KmsHistoryControl";
import { editorConflictPatch } from "../components/kms-edit/history-restore";
import { appDetailPath } from "@shell/lib/app-routes";
import { CreateKmsCredentialModal } from "../components/CreateKmsCredentialModal";
import {
  applyKmsConfigToForm,
  canAttachFromConfig,
  canShowDetach,
  configBlocksMutations,
  isCloudKmsSource,
  isHostedCmkUi,
  jobInFlight,
  jobProgressPercent,
  kmsSourceLabel,
  readStoredKmsJobId,
  safeJobProgressEntries,
  shouldShowJobCard,
  writeStoredKmsJobId,
  type KmsFormState,
  type KmsSource,
} from "../lib/kms-ui";
import { trackAction } from "@shell/telemetry";
import { runtimeConfig } from "@shell/utils/runtime-config";
import { Badge } from "@shell/components/ui/badge";
import { Button } from "@shell/components/ui/button";
import { Progress } from "@shell/components/ui/progress";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@shell/components/ui/alert-dialog";

type ConfirmAction = "attach" | "detach" | "rotate" | null;

type ListedCredential = {
  id: string;
  key: string;
  description: string | null;
  revision?: number;
};

function publicErrorMessage(err: unknown, secret: string): string {
  const message = err instanceof Error ? err.message : "Credential edit failed";
  if (secret && message.includes(secret)) return "Credential edit failed";
  return message;
}

function credentialPayloadKey(payload: KmsCredentialEditBody): string {
  const value = payload.value ?? "";
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash) ^ value.charCodeAt(index);
  }
  return `${payload.name}\n${payload.description ?? ""}\n${value.length}:${hash >>> 0}`;
}

function configRevision(config: { revision?: number; implicit?: boolean } | null | undefined): number {
  if (!config) return 0;
  if (typeof config.revision === "number") return config.revision;
  return config.implicit ? 0 : 1;
}

function editBody(form: KmsFormState, cloudSelected: boolean): KmsConfigEditBody {
  if (!cloudSelected) {
    return { source: "managed", key_ref: null, region: null, credential_secret_id: null };
  }
  return {
    source: form.source,
    key_ref: form.keyRef.trim() || null,
    region: form.region.trim() || null,
    credential_secret_id: form.credentialId || null,
  };
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case "active":
      return "border-border text-accent-ink";
    case "pending":
      return "border-amber-500/40 text-amber-700 dark:text-amber-300";
    case "rotating":
      return "border-sky-500/40 text-sky-700 dark:text-sky-300";
    case "unavailable":
      return "border-red-500/40 text-red-300";
    default:
      return "";
  }
}

export default function KeyManagement() {
  const enabled = isEnterpriseUiEnabled();
  const { data: systemStatus } = useManagementSystemStatus();
  const { data: config, isLoading, isError, error, refetch, isFetching } = useOrgKmsConfig();
  const {
    data: appsPayload,
    isLoading: appsLoading,
    isError: appsError,
    refetch: refetchApps,
  } = useOrgKmsApps();
  const previewConfig = usePreviewOrgKmsConfig();
  const commitConfig = useCommitOrgKmsConfig();
  const previewCredential = usePreviewOrgKmsCredential();
  const commitCredential = useCommitOrgKmsCredential();
  const verify = useVerifyOrgKms();
  const rotateKek = useRotateOrgKmsKek();
  const attach = useAttachOrgKms();
  const detach = useDetachOrgKms();
  const queryClient = useQueryClient();

  const hosted = isHostedCmkUi({
    deploymentMode: systemStatus?.system?.deployment_mode,
    runtimeDeploymentMode: runtimeConfig.deploymentMode,
  });

  const [form, setForm] = useState<KmsFormState>({
    source: "managed",
    keyRef: "",
    region: "",
    credentialId: "",
  });
  const [syncedOrgId, setSyncedOrgId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmAction>(null);
  const [editingImplicit, setEditingImplicit] = useState(false);
  const [preview, setPreview] = useState<KmsConfigPreview | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [revisionOverride, setRevisionOverride] = useState<number | null>(null);
  const [credentialDrafts, setCredentialDrafts] = useState<Record<string, CredentialDraft>>({});
  const [credentialPreviews, setCredentialPreviews] = useState<Record<string, KmsCredentialPreview | null>>({});
  const [credentialPreviewKeys, setCredentialPreviewKeys] = useState<Record<string, string>>({});
  const [credentialConflicts, setCredentialConflicts] = useState<Record<string, string | null>>({});
  const [credentialRevisions, setCredentialRevisions] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!config) return;
    const next = applyKmsConfigToForm(form, config, syncedOrgId);
    if (next.syncedOrgId !== syncedOrgId) {
      setSyncedOrgId(next.syncedOrgId);
      setForm(next.form);
      setEditingImplicit(false);
      setPreview(null);
      setPreviewKey(null);
      setConflict(null);
      setRevisionOverride(null);
      setCredentialDrafts({});
      setCredentialPreviews({});
      setCredentialPreviewKeys({});
      setCredentialConflicts({});
      setCredentialRevisions({});
    }
    // Only seed on org change so credential-create refetch cannot wipe the new id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config?.org_id]);

  useEffect(() => {
    if (!config?.org_id || jobId) return;
    const stored = readStoredKmsJobId(config.org_id);
    if (stored) setJobId(stored);
  }, [config?.org_id, jobId]);

  const { data: job } = useOrgKmsJob(jobId);

  useEffect(() => {
    if (job?.status !== "succeeded" && job?.status !== "failed") return;
    void queryClient.invalidateQueries({ queryKey: ["enterprise", "kms"] });
    if (job.status === "succeeded") {
      writeStoredKmsJobId(config?.org_id, null);
    }
  }, [job?.status, job, queryClient, config?.org_id]);

  const rememberJob = (id: string) => {
    setJobId(id);
    writeStoredKmsJobId(config?.org_id, id);
  };

  const dismissJob = () => {
    writeStoredKmsJobId(config?.org_id, null);
    setJobId(null);
  };

  const busy = previewConfig.isPending || commitConfig.isPending || previewCredential.isPending
    || commitCredential.isPending || verify.isPending || rotateKek.isPending
    || attach.isPending || detach.isPending;
  const mutatingLocked = configBlocksMutations(config) || jobInFlight(job);
  const cloudSelected = isCloudKmsSource(form.source);
  const cloudAttached = isCloudKmsSource(config?.source);
  const credentials = (config?.credentials ?? []) as ListedCredential[];
  const attachReady = config ? canAttachFromConfig(config) : false;
  const detachReady = canShowDetach(config?.status);
  const showJob = shouldShowJobCard({ jobStatus: job?.status, configStatus: config?.status });

  const confirmCopy = useMemo(() => {
    switch (confirm) {
      case "attach":
        return {
          title: "Attach wrapping key?",
          body: "This starts a background rewrap of project data keys under your organization key. Ciphertexts stay in place. Raw key material is never shown.",
          action: "Attach",
        };
      case "detach":
        return {
          title: "Detach to managed wrapping?",
          body: "This rewraps project data keys under the install-managed key. Existing encryption continues. Contact support only if detach cannot complete.",
          action: "Detach",
        };
      case "rotate":
        return {
          title: "Rotate organization KEK?",
          body: "This re-wraps the organization key under the current cloud key reference. It does not rotate project data keys or display key material.",
          action: "Rotate KEK",
        };
      default:
        return null;
    }
  }, [confirm]);

  const body = editBody(form, cloudSelected);
  const bodyKey = JSON.stringify(body);
  const revision = revisionOverride ?? configRevision(config as { revision?: number; implicit?: boolean } | undefined);
  const previewFresh = preview !== null && previewKey === bodyKey && !preview.validation_code;
  const forbidden = isError && error instanceof EnterpriseApiError && error.status === 403;
  let phase: ConfigEditPhase = "editor";
  if (isLoading) phase = "loading";
  else if (forbidden) phase = "forbidden";
  else if (isError || !config) phase = "error";
  else if (config.implicit && !editingImplicit) phase = "implicit-managed";

  let credentialPhase: CredentialEditPhase = "editor";
  if (isLoading) credentialPhase = "loading";
  else if (forbidden) credentialPhase = "forbidden";
  else if (isError || !config) credentialPhase = "error";
  else if (credentials.length === 0) credentialPhase = "empty";

  const credentialPayload = (draft: CredentialDraft): KmsCredentialEditBody => {
    const description = draft.description.trim();
    return {
      name: draft.name.trim(),
      description: description.length > 0 ? description : null,
      ...(draft.value.length > 0 ? { value: draft.value } : {}),
    };
  };

  const onPreviewCredential = async (id: string, payload: KmsCredentialEditBody, payloadKey: string) => {
    try {
      const result = await previewCredential.mutateAsync({ id, ...payload });
      setCredentialPreviews(prev => ({ ...prev, [id]: result }));
      setCredentialPreviewKeys(prev => ({ ...prev, [id]: payloadKey }));
      setCredentialConflicts(prev => ({ ...prev, [id]: null }));
      if (typeof result.revision === "number") {
        setCredentialRevisions(prev => ({ ...prev, [id]: result.revision }));
      }
    } catch (err) {
      toast.error(publicErrorMessage(err, payload.value ?? ""));
    }
  };

  const onCommitCredential = async (id: string, payload: KmsCredentialEditBody, revision: number) => {
    try {
      const saved = await commitCredential.mutateAsync({ id, ...payload, revision });
      setCredentialDrafts(prev => ({
        ...prev,
        [id]: {
          name: saved.key,
          description: saved.description ?? "",
          value: "",
        },
      }));
      setCredentialPreviews(prev => ({ ...prev, [id]: null }));
      setCredentialPreviewKeys(prev => ({ ...prev, [id]: "" }));
      setCredentialConflicts(prev => ({ ...prev, [id]: null }));
      if (typeof saved.revision === "number") {
        setCredentialRevisions(prev => ({ ...prev, [id]: saved.revision }));
      }
      toast.success("KMS credential updated. The value is not shown.");
    } catch (err) {
      if (err instanceof EnterpriseApiError && err.code === "KMS_EDIT_CONFLICT") {
        const current = (err.body as { current?: { revision?: number } } | null)?.current;
        const patch = editorConflictPatch(current);
        if (patch.revision !== null) {
          setCredentialRevisions(prev => ({ ...prev, [id]: patch.revision as number }));
        }
        setCredentialPreviews(prev => ({ ...prev, [id]: null }));
        setCredentialPreviewKeys(prev => ({ ...prev, [id]: "" }));
        setCredentialConflicts(prev => ({
          ...prev,
          [id]: err.message || "KMS credential changed since it was loaded.",
        }));
        return;
      }
      toast.error(publicErrorMessage(err, payload.value ?? ""));
    }
  };

  const onPreview = async () => {
    try {
      const result = await previewConfig.mutateAsync(body);
      setPreview(result);
      setPreviewKey(JSON.stringify(body));
      setConflict(null);
      if (typeof result.revision === "number") setRevisionOverride(result.revision);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to preview key configuration");
    }
  };

  const onCommit = async () => {
    try {
      const next = await commitConfig.mutateAsync({ ...body, revision });
      setPreview(null);
      setPreviewKey(null);
      setConflict(null);
      setRevisionOverride(null);
      toast.success(
        next.source === "managed"
          ? "Organization wrapping set to managed."
          : "Cloud key configuration saved. Verify, then attach to finish.",
      );
    } catch (err) {
      if (err instanceof EnterpriseApiError && err.code === "KMS_EDIT_CONFLICT") {
        const current = (err.body as { current?: { revision?: number } } | null)?.current;
        const patch = editorConflictPatch(current);
        if (patch.revision !== null) setRevisionOverride(patch.revision);
        setPreview(null);
        setPreviewKey(null);
        setConflict(err.message);
        return;
      }
      if (err instanceof EnterpriseApiError && err.code) {
        setPreview({
          revision,
          before: {
            source: config?.source ?? "managed",
            status: config?.status ?? "active",
            key_ref: config?.key_ref ?? null,
            region: config?.region ?? null,
            credential_secret_id: config?.credential_secret_id ?? null,
          },
          after: {
            source: body.source,
            status: config?.status ?? "active",
            key_ref: body.key_ref ?? null,
            region: body.region ?? null,
            credential_secret_id: body.credential_secret_id ?? null,
          },
          diff: preview?.diff ?? [],
          validation_code: err.code,
          validation_message: err.message,
        });
        setPreviewKey(JSON.stringify(body));
        return;
      }
      toast.error(err instanceof Error ? err.message : "Failed to update key configuration");
    }
  };

  const onVerify = async () => {
    try {
      const result = await verify.mutateAsync();
      toast.success(result.ok ? "Wrapping key verified." : "Verify completed.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Verify failed");
    }
  };

  const runConfirmed = async () => {
    const action = confirm;
    setConfirm(null);
    try {
      if (action === "attach") {
        trackAction("kms_attach_started", { source: form.source });
        const next = await attach.mutateAsync();
        rememberJob(next.id);
        toast.success("Attach rewrap queued.");
      } else if (action === "detach") {
        const next = await detach.mutateAsync();
        rememberJob(next.id);
        toast.success("Detach to managed queued.");
      } else if (action === "rotate") {
        await rotateKek.mutateAsync();
        toast.success("Organization KEK rotated.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Key management action failed");
    }
  };

  if (!enabled) {
    return (
      <div className="mx-auto max-w-4xl space-y-4 px-6 py-8">
        <h1 className="text-2xl font-semibold">Key management</h1>
        <p className="text-sm text-muted-foreground">
          Enterprise modules are not enabled on this dashboard build.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-6 py-8">
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-semibold text-foreground">
              <LockKeyhole className="size-4 text-muted-foreground" />
              Key management
            </h1>
            <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
              Encrypted at rest and in transit.
              This page is not a place to view PEM, KEK, DEK, or credential values.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void refetch();
              void refetchApps();
            }}
            disabled={isFetching}
          >
            <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      <ConfigEdit
        phase={phase}
        errorMessage={error instanceof Error ? error.message : "Failed to load key configuration"}
        onRetry={() => {
          void refetch();
        }}
        onStartEdit={() => setEditingImplicit(true)}
        draft={{
          source: form.source,
          key_ref: form.keyRef,
          region: form.region,
          credential_secret_id: form.credentialId,
        }}
        onDraftChange={next => {
          setForm({
            source: next.source as KmsSource,
            keyRef: next.key_ref,
            region: next.region,
            credentialId: next.credential_secret_id,
          });
        }}
        credentials={credentials.map(credential => ({
          id: credential.id,
          label: credential.key,
        }))}
        hosted={hosted}
        locked={mutatingLocked}
        busy={busy}
        canCommit={previewFresh && !mutatingLocked}
        preview={preview}
        conflict={conflict ? { message: conflict } : null}
        onPreview={() => {
          void onPreview();
        }}
        onCommit={() => {
          void onCommit();
        }}
        onAddCredential={() => setCreateOpen(true)}
        history={
          config && !forbidden ? (
            <KmsHistoryControl
              resource="config"
              resourceId={config.org_id}
              revision={revision}
              onRestored={(result: KmsRollbackResult) => {
                setRevisionOverride(result.revision);
                setPreview(null);
                setPreviewKey(null);
                setConflict(null);
                if (
                  result.source === "managed" ||
                  result.source === "aws-kms" ||
                  result.source === "gcp-kms" ||
                  result.source === "azure-kv"
                ) {
                  setForm({
                    source: result.source,
                    keyRef: result.key_ref ?? "",
                    region: result.region ?? "",
                    credentialId: result.credential_secret_id ?? "",
                  });
                }
              }}
              onConflict={current => {
                const patch = editorConflictPatch(current);
                if (patch.revision !== null) setRevisionOverride(patch.revision);
                setPreview(null);
                setPreviewKey(null);
                setConflict("Organization KMS config changed since it was loaded.");
              }}
            />
          ) : null
        }
      />

      {credentialPhase === "editor" ? (
        <div className="space-y-2">
          <h3 className="text-sm font-medium">Configured credentials</h3>
          {credentials.map(credential => {
            const draft = credentialDrafts[credential.id] ?? {
              name: credential.key,
              description: credential.description ?? "",
              value: "",
            };
            const payload = credentialPayload(draft);
            const payloadKey = credentialPayloadKey(payload);
            const rowPreview = credentialPreviews[credential.id] ?? null;
            const previewFresh = rowPreview !== null
              && credentialPreviewKeys[credential.id] === payloadKey
              && !rowPreview.validation_code;
            const revision = credentialRevisions[credential.id]
              ?? (typeof credential.revision === "number" ? credential.revision : rowPreview?.revision ?? 1);
            const rowConflict = credentialConflicts[credential.id];
            return (
              <CredentialEdit
                key={credential.id}
                phase="editor"
                credentialId={credential.id}
                draft={draft}
                onDraftChange={next => {
                  setCredentialDrafts(prev => ({ ...prev, [credential.id]: next }));
                }}
                busy={busy}
                canCommit={previewFresh && !mutatingLocked}
                preview={rowPreview}
                conflict={rowConflict ? { message: rowConflict } : null}
                onPreview={() => {
                  void onPreviewCredential(credential.id, payload, payloadKey);
                }}
                onCommit={() => {
                  void onCommitCredential(credential.id, payload, revision);
                }}
                history={
                  <KmsHistoryControl
                    resource="key"
                    resourceId={credential.id}
                    revision={revision}
                    onRestored={result => {
                      setCredentialRevisions(prev => ({ ...prev, [credential.id]: result.revision }));
                      setCredentialDrafts(prev => ({
                        ...prev,
                        [credential.id]: {
                          name: result.key ?? draft.name,
                          description: result.description ?? "",
                          value: "",
                        },
                      }));
                      setCredentialPreviews(prev => ({ ...prev, [credential.id]: null }));
                      setCredentialPreviewKeys(prev => ({ ...prev, [credential.id]: "" }));
                      setCredentialConflicts(prev => ({ ...prev, [credential.id]: null }));
                    }}
                    onConflict={current => {
                      const patch = editorConflictPatch(current);
                      if (patch.revision !== null) {
                        setCredentialRevisions(prev => ({ ...prev, [credential.id]: patch.revision as number }));
                      }
                      setCredentialPreviews(prev => ({ ...prev, [credential.id]: null }));
                      setCredentialPreviewKeys(prev => ({ ...prev, [credential.id]: "" }));
                      setCredentialConflicts(prev => ({
                        ...prev,
                        [credential.id]: "KMS credential changed since it was loaded.",
                      }));
                    }}
                  />
                }
              />
            );
          })}
        </div>
      ) : (
        <CredentialEdit
          phase={credentialPhase}
          errorMessage={error instanceof Error ? error.message : "Failed to load KMS credentials"}
          onRetry={() => {
            void refetch();
          }}
          busy={busy}
        />
      )}

      {config && !forbidden && (
        <>
          <article className="rounded-xl border border-border bg-card/50 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-medium">Status</h2>
              <div className="flex flex-wrap gap-2">
                <Badge variant="outline" className="font-mono">
                  {kmsSourceLabel(config.source)}
                </Badge>
                <Badge variant="outline" className={statusBadgeClass(config.status)}>
                  {config.status}
                </Badge>
              </div>
            </div>
            <dl className="grid gap-3 text-sm md:grid-cols-2">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">KEK version</dt>
                <dd className="font-medium">{config.kek_version}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Last verified</dt>
                <dd className="font-medium">
                  {config.last_verified_at
                    ? new Date(config.last_verified_at).toLocaleString()
                    : "never"}
                </dd>
              </div>
              {config.key_ref && (
                <div className="flex justify-between gap-4 md:col-span-2">
                  <dt className="text-muted-foreground">Key reference</dt>
                  <dd className="font-mono text-xs break-all text-right">{config.key_ref}</dd>
                </div>
              )}
              {config.region && (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Region</dt>
                  <dd className="font-medium">{config.region}</dd>
                </div>
              )}
              {config.implicit && (
                <div className="md:col-span-2 text-muted-foreground">
                  Implicit default — no organization key row yet. Wrapping is managed by this install.
                </div>
              )}
            </dl>
            {config.last_error && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                {config.last_error}
              </p>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <Button variant="outline" onClick={() => void onVerify()} disabled={busy || mutatingLocked}>
                <ShieldCheck className="size-4" />
                Verify
              </Button>
            </div>
          </article>

          {hosted && (cloudAttached || detachReady) && (
            <div className="flex flex-wrap gap-2">
              {cloudAttached && config.status === "pending" && (
                <Button
                  variant="outline"
                  disabled={busy || mutatingLocked || !attachReady}
                  onClick={() => setConfirm("attach")}
                >
                  Attach
                </Button>
              )}
              {cloudAttached && config.status === "active" && (
                <Button
                  variant="outline"
                  disabled={busy || mutatingLocked}
                  onClick={() => setConfirm("rotate")}
                >
                  Rotate KEK
                </Button>
              )}
              {cloudAttached && detachReady && (
                <Button
                  variant="outline"
                  disabled={busy || mutatingLocked}
                  onClick={() => setConfirm("detach")}
                >
                  Detach to managed
                </Button>
              )}
            </div>
          )}
          {hosted && cloudAttached && config.status === "pending" && (
            <p className="text-xs text-muted-foreground">
              {attachReady
                ? "Verify succeeded. Attach rewraps project data keys under this cloud key."
                : "Commit the key reference and credential, then Verify, then Attach. To abandon, commit provider as Managed by EnvSync."}
            </p>
          )}

          {showJob && (
            <article className="rounded-xl border border-border bg-card/50 p-6 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h2 className="text-lg font-medium">Attach / detach progress</h2>
                {job?.status === "failed" && (
                  <Button variant="outline" size="sm" onClick={dismissJob}>
                    Dismiss
                  </Button>
                )}
              </div>
              <p className="text-sm text-muted-foreground">
                {job
                  ? `${job.kind.replaceAll("_", " ")} is ${job.status}.`
                  : "A data-key rewrap is in progress."}
              </p>
              <Progress value={job ? jobProgressPercent(job) : 40} />
              {job?.error_message && (
                <p className="text-xs text-red-300">{job.error_message}</p>
              )}
              {safeJobProgressEntries(job?.progress).length > 0 && (
                <dl className="grid gap-1 text-xs text-muted-foreground">
                  {safeJobProgressEntries(job?.progress).map(([key, value]) => (
                    <div key={key} className="flex justify-between gap-4">
                      <dt>{key}</dt>
                      <dd className="font-mono">{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </article>
          )}

          <article className="rounded-xl border border-border bg-card/50 p-6 space-y-4">
            <h2 className="text-lg font-medium">Project data-key metadata</h2>
            <p className="text-sm text-muted-foreground">
              Per-project wrapping metadata from the platform key service. Versions and counts
              only — no key material.
            </p>
            {appsLoading ? (
              <p className="text-sm text-muted-foreground">Loading project key info…</p>
            ) : appsError ? (
              <p className="text-sm text-muted-foreground">
                Project key metadata is unavailable right now. Encryption status is still shown above.
              </p>
            ) : !appsPayload?.apps?.length ? (
              <p className="text-sm text-muted-foreground">No projects yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-muted-foreground">
                    <tr className="border-b border-border">
                      <th className="py-2 pr-4 font-medium">Project</th>
                      <th className="py-2 pr-4 font-medium">Status</th>
                      <th className="py-2 pr-4 font-medium">Version</th>
                      <th className="py-2 font-medium">Encryptions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {appsPayload.apps.map(app => (
                      <tr key={app.app_id} className="border-b border-border/60">
                        <td className="py-2 pr-4">
                          <Link
                            className="underline-offset-2 hover:underline"
                            to={appDetailPath(app.app_id)}
                          >
                            {app.name}
                          </Link>
                        </td>
                        <td className="py-2 pr-4">
                          <Badge variant="outline">{app.status}</Badge>
                        </td>
                        <td className="py-2 pr-4 font-mono text-xs">{app.version ?? "—"}</td>
                        <td className="py-2 text-muted-foreground">
                          {app.encryption_count ?? "—"}
                          {app.max_encryptions != null ? ` / ${app.max_encryptions}` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        </>
      )}

      <CreateKmsCredentialModal
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={id => setForm(prev => ({ ...prev, credentialId: id }))}
      />

      <AlertDialog open={confirm !== null} onOpenChange={open => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmCopy?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirmCopy?.body}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void runConfirmed()}>
              {confirmCopy?.action}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
