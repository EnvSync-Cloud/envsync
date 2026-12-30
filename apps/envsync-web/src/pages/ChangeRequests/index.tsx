import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { Ban, Check, GitPullRequest, Plus, ShieldAlert, X } from "lucide-react";
import { toast } from "sonner";

import { api, sdk } from "@/api";
import { useAuthContext } from "@/contexts/auth";
import { PageShell } from "@/components/PageShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { AgentChangeRequests } from "./agent-changes";
import { emptyDirectEntry, mapDirectEntries, type DirectEntry } from "./direct-entries";

type RequestMode = "direct" | "promotion";
type ActiveView = "requests" | "create";

const getStatusClass = (status: string) => {
  if (status === "approved") return "border border-border bg-transparent font-normal text-accent-ink";
  if (status === "applying") return "bg-amber-500/10 text-amber-200";
  if (status === "failed") return "bg-orange-500/10 text-orange-200";
  if (status === "rejected") return "bg-red-500/10 text-red-200";
  if (status === "cancelled") return "bg-muted text-foreground";
  return "bg-amber-500/10 text-amber-200";
};

const ChangeRequests = () => {
  const { appId: routeAppId } = useParams();
  const isProjectScoped = Boolean(routeAppId);
  const { user, isLoading: isAuthLoading, isAuthenticated } = useAuthContext();
  const authEnabled = !isAuthLoading && isAuthenticated;
  const canReview = Boolean(user?.role?.is_admin || user?.role?.is_master);

  const { data: requests = [] } = api.changeRequests.getChangeRequests(
    { appId: routeAppId },
    {
      enabled: authEnabled,
    },
  );
  const { data: apps = [] } = api.applications.allApplications({
    enabled: authEnabled,
  });

  const [activeView, setActiveView] = useState<ActiveView>("requests");
  const [selectedAppId, setSelectedAppId] = useState(routeAppId ?? "");
  const [mode, setMode] = useState<RequestMode>("direct");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [targetEnvTypeId, setTargetEnvTypeId] = useState("");
  const [sourceEnvTypeId, setSourceEnvTypeId] = useState("");
  const [envEntries, setEnvEntries] = useState<DirectEntry[]>([emptyDirectEntry()]);
  const [secretEntries, setSecretEntries] = useState<DirectEntry[]>([emptyDirectEntry()]);

  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const { data: selectedRequest } = api.changeRequests.getChangeRequest(
    selectedRequestId || undefined,
    { enabled: authEnabled }
  );

  const [appDetail, setAppDetail] = useState<
    Awaited<ReturnType<typeof sdk.applications.getApp>> | null
  >(null);

  useEffect(() => {
    if (routeAppId) setSelectedAppId(routeAppId);
  }, [routeAppId]);

  useEffect(() => {
    let cancelled = false;
    if (!selectedAppId) {
      setAppDetail(null);
      return;
    }

    sdk.applications
      .getApp(selectedAppId)
      .then((response) => {
        if (!cancelled) setAppDetail(response);
      })
      .catch(() => {
        if (!cancelled) setAppDetail(null);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedAppId]);

  const createDirect = api.changeRequests.createDirect({
    onSuccess: () => {
      toast.success("Change request created");
      setActiveView("requests");
      setTitle("");
      setMessage("");
      setEnvEntries([emptyDirectEntry()]);
      setSecretEntries([emptyDirectEntry()]);
    },
    onError: ({ error }) =>
      toast.error(error.message || "Failed to create request"),
  });

  const createPromotion = api.changeRequests.createPromotion({
    onSuccess: () => {
      toast.success("Promotion request created");
      setActiveView("requests");
      setTitle("");
      setMessage("");
    },
    onError: ({ error }) =>
      toast.error(error.message || "Failed to create request"),
  });

  const approve = api.changeRequests.approve({
    onSuccess: () => {
      toast.success("Change request approved");
      setSelectedRequestId(null);
    },
    onError: ({ error }) =>
      toast.error(error.message || "Failed to approve request"),
  });

  const reject = api.changeRequests.reject({
    onSuccess: () => {
      toast.success("Change request rejected");
      setSelectedRequestId(null);
      setRejectReason("");
    },
    onError: ({ error }) =>
      toast.error(error.message || "Failed to reject request"),
  });

  const cancel = api.changeRequests.cancel({
    onSuccess: () => toast.success("Change request cancelled"),
    onError: ({ error }) =>
      toast.error(error.message || "Failed to cancel request"),
  });

  const envTypes = appDetail?.env_types || [];

  const submit = () => {
    if (!selectedAppId || !targetEnvTypeId || !title.trim() || !message.trim()) {
      toast.error("Please fill in all required fields.");
      return;
    }

    if (mode === "promotion") {
      if (!sourceEnvTypeId) return;
      createPromotion.mutate({
        app_id: selectedAppId,
        source_env_type_id: sourceEnvTypeId,
        target_env_type_id: targetEnvTypeId,
        title: title.trim(),
        message: message.trim(),
      });
      return;
    }

    const envs = mapDirectEntries(envEntries);
    const secrets = mapDirectEntries(secretEntries);

    createDirect.mutate({
      app_id: selectedAppId,
      target_env_type_id: targetEnvTypeId,
      title: title.trim(),
      message: message.trim(),
      envs: envs.length > 0 ? envs : undefined,
      secrets: secrets.length > 0 ? secrets : undefined,
    });
  };

  const requestRows = useMemo(
    () =>
      requests.map((request) => {
        const app = apps.find((entry) => entry.id === request.app_id);
        return {
          ...request,
          appName: app?.name || request.app_id,
        };
      }),
    [apps, requests],
  );

  const pendingRequests = requestRows.filter(
    (request) => request.status === "pending"
  ).length;

  return (
    <div className="animate-page-enter space-y-6">
      <PageShell
        title={isProjectScoped ? "Approvals" : "Change Requests"}
        description={
          isProjectScoped
            ? "Review a change to this project's variables or secrets before it is applied."
            : "Review changes to variables or secrets before they are applied."
        }
        icon={GitPullRequest}
        stats={
          pendingRequests > 0
            ? [{ label: "Pending", value: pendingRequests }]
            : undefined
        }
        actions={
            <Button type="button" data-testid="change-requests-tab-create" onClick={() => setActiveView("create")}>
              <Plus className="mr-2 size-4" />
              Create Request
            </Button>
        }
      >
        <div className="space-y-6">
        <Dialog open={activeView === "create"} onOpenChange={(open) => setActiveView(open ? "create" : "requests")}>
          <DialogContent className="max-h-[85vh] overflow-y-auto border-border bg-card sm:max-w-3xl" data-testid="change-requests-create-panel">
            <DialogHeader>
              <DialogTitle className="text-foreground">Create Request</DialogTitle>
              <p className="text-sm text-muted-foreground">
                {mode === "promotion"
                  ? "Promote values from one environment into a protected target."
                  : "Propose a change on a protected environment."}
              </p>
            </DialogHeader>
            <div className="space-y-4">
                <div className={isProjectScoped ? "space-y-2" : "grid gap-4 md:grid-cols-2"}>
                  <div className="space-y-2">
                    <Label htmlFor="change-requests-request-type" className="text-foreground">Request type</Label>
                    <Select
                      value={mode}
                      onValueChange={(value) => setMode(value as RequestMode)}
                    >
                      <SelectTrigger
                        id="change-requests-request-type"
                        data-testid="change-request-mode-select"
                        className="bg-card text-foreground"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="border-border bg-card">
                        <SelectItem value="direct" className="text-foreground">
                          Direct protected change
                        </SelectItem>
                        <SelectItem value="promotion" className="text-foreground">
                          Promotion request
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {!isProjectScoped && (
                  <div className="space-y-2">
                    <Label htmlFor="change-requests-project" className="text-foreground">Project</Label>
                    <Select value={selectedAppId} onValueChange={setSelectedAppId}>
                      <SelectTrigger
                        id="change-requests-project"
                        data-testid="change-request-project-select"
                        className="bg-card text-foreground"
                      >
                        <SelectValue placeholder="Select project" />
                      </SelectTrigger>
                      <SelectContent className="border-border bg-card">
                        {apps.map((app) => (
                          <SelectItem key={app.id} value={app.id} className="text-foreground">
                            {app.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="change-requests-title" className="text-foreground">Title</Label>
                  <Input
                    id="change-requests-title"
                    data-testid="change-request-title-input"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    className="bg-card text-foreground"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="change-requests-message" className="text-foreground">Message</Label>
                  <Textarea
                    id="change-requests-message"
                    data-testid="change-request-message-input"
                    value={message}
                    onChange={(event) => setMessage(event.target.value)}
                    rows={3}
                    className="min-h-0 bg-card text-foreground"
                  />
                </div>

                <div className={mode === "promotion" ? "grid gap-4 md:grid-cols-2" : "space-y-2"}>
                  {mode === "promotion" && (
                    <div className="space-y-2">
                      <Label htmlFor="change-requests-source-environment" className="text-foreground">Source environment</Label>
                      <Select
                        value={sourceEnvTypeId}
                        onValueChange={setSourceEnvTypeId}
                      >
                        <SelectTrigger
                          id="change-requests-source-environment"
                          data-testid="change-request-source-env-select"
                          className="bg-card text-foreground"
                        >
                          <SelectValue placeholder="Select source" />
                        </SelectTrigger>
                        <SelectContent className="border-border bg-card">
                          {envTypes.map((envType) => (
                            <SelectItem
                              key={envType.id}
                              value={envType.id}
                              className="text-foreground"
                            >
                              {envType.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label htmlFor="change-requests-target-environment" className="text-foreground">Target environment</Label>
                    <Select
                      value={targetEnvTypeId}
                      onValueChange={setTargetEnvTypeId}
                    >
                      <SelectTrigger
                        id="change-requests-target-environment"
                        data-testid="change-request-target-env-select"
                        className="bg-card text-foreground"
                      >
                        <SelectValue placeholder="Select target" />
                      </SelectTrigger>
                      <SelectContent className="border-border bg-card">
                        {envTypes.map((envType) => (
                          <SelectItem
                            key={envType.id}
                            value={envType.id}
                            className="text-foreground"
                          >
                            {envType.name}{" "}
                            {envType.is_protected ? "(protected)" : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {mode === "direct" && (
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-3">
                      <Label className="text-foreground">Variables</Label>
                      {envEntries.map((entry, index) => (
                        <div key={`env-entry-${index}`} className="space-y-2">
                          <Input
                            aria-label={`Variable ${index + 1} key`}
                            data-testid={index === 0 ? "change-request-env-key-input" : undefined}
                            value={entry.key}
                            onChange={(event) =>
                              setEnvEntries((current) =>
                                current.map((row, rowIndex) =>
                                  rowIndex === index ? { ...row, key: event.target.value } : row
                                )
                              )
                            }
                            placeholder="DATABASE_URL"
                            className="bg-card text-foreground"
                          />
                          <Textarea
                            aria-label={`Variable ${index + 1} value`}
                            data-testid={index === 0 ? "change-request-env-value-input" : undefined}
                            value={entry.value}
                            onChange={(event) =>
                              setEnvEntries((current) =>
                                current.map((row, rowIndex) =>
                                  rowIndex === index ? { ...row, value: event.target.value } : row
                                )
                              )
                            }
                            placeholder="postgres://..."
                            rows={2}
                            className="min-h-0 bg-card text-foreground"
                          />
                          {envEntries.length > 1 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setEnvEntries((current) => current.filter((_, rowIndex) => rowIndex !== index))
                              }
                            >
                              Remove variable
                            </Button>
                          )}
                        </div>
                      ))}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setEnvEntries((current) => [...current, emptyDirectEntry()])}
                      >
                        Add variable
                      </Button>
                    </div>
                    <div className="space-y-3">
                      <Label className="text-foreground">Secrets</Label>
                      {secretEntries.map((entry, index) => (
                        <div key={`secret-entry-${index}`} className="space-y-2">
                          <Input
                            aria-label={`Secret ${index + 1} key`}
                            data-testid={index === 0 ? "change-request-secret-key-input" : undefined}
                            value={entry.key}
                            onChange={(event) =>
                              setSecretEntries((current) =>
                                current.map((row, rowIndex) =>
                                  rowIndex === index ? { ...row, key: event.target.value } : row
                                )
                              )
                            }
                            placeholder="API_TOKEN"
                            className="bg-card text-foreground"
                          />
                          <Textarea
                            aria-label={`Secret ${index + 1} value`}
                            data-testid={index === 0 ? "change-request-secret-value-input" : undefined}
                            value={entry.value}
                            onChange={(event) =>
                              setSecretEntries((current) =>
                                current.map((row, rowIndex) =>
                                  rowIndex === index ? { ...row, value: event.target.value } : row
                                )
                              )
                            }
                            placeholder="secret value"
                            rows={2}
                            className="min-h-0 bg-card text-foreground"
                          />
                          {secretEntries.length > 1 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setSecretEntries((current) => current.filter((_, rowIndex) => rowIndex !== index))
                              }
                            >
                              Remove secret
                            </Button>
                          )}
                        </div>
                      ))}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setSecretEntries((current) => [...current, emptyDirectEntry()])}
                      >
                        Add secret
                      </Button>
                    </div>
                  </div>
                )}

                <DialogFooter>
                <Button
                  type="button"
                  onClick={submit}
                  data-testid="change-request-submit-button"
                >
                  Submit request
                </Button>
                </DialogFooter>
            </div>
          </DialogContent>
        </Dialog>
            <Card data-testid="change-requests-list" className="border-border bg-card/70">
              <CardContent className="pt-6">
                {requestRows.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">No requests yet.</p>
                ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="border-border hover:bg-transparent">
                      <TableHead className="text-muted-foreground">Title</TableHead>
                      <TableHead className="text-muted-foreground">Project</TableHead>
                      <TableHead className="text-muted-foreground">Type</TableHead>
                      <TableHead className="text-muted-foreground">Status</TableHead>
                      <TableHead className="text-muted-foreground">Items</TableHead>
                      <TableHead className="text-right text-muted-foreground">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {requestRows.map((request) => (
                      <TableRow key={request.id} className="border-border">
                        <TableCell className="text-foreground">{request.title}</TableCell>
                        <TableCell className="text-muted-foreground">{request.appName}</TableCell>
                        <TableCell className="text-muted-foreground capitalize">
                          {request.request_kind}
                        </TableCell>
                        <TableCell>
                          <Badge className={getStatusClass(request.status)}>
                            {request.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {request.env_item_count} env / {request.secret_item_count} secret
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-2">
                            <Button
                              variant="ghost"
                              className="text-foreground"
                              data-testid="change-request-view-button"
                              onClick={() => setSelectedRequestId(request.id)}
                            >
                              View
                            </Button>
                            {request.status === "pending" &&
                              canReview && (
                                <Button
                                  variant="outline"
                                  data-testid="change-request-approve-button"
                                  disabled={approve.isPending}
                                  onClick={() =>
                                    approve.mutate({
                                      id: request.id,
                                      app_id: request.app_id,
                                    })
                                  }
                                >
                                  <Check className="mr-1 size-4" />
                                  Approve
                                </Button>
                              )}
                            {request.status === "failed" &&
                              canReview && (
                                <Button
                                  variant="ghost"
                                  className="text-amber-300 hover:bg-amber-950 hover:text-amber-200"
                                  data-testid="change-request-retry-button"
                                  disabled={approve.isPending}
                                  onClick={() =>
                                    approve.mutate({
                                      id: request.id,
                                      app_id: request.app_id,
                                    })
                                  }
                                >
                                  <Check className="mr-1 size-4" />
                                  Retry
                                </Button>
                              )}
                            {request.status === "pending" &&
                              request.requested_by_user_id === user?.user?.id && (
                                <Button
                                  variant="ghost"
                                  className="text-muted-foreground hover:bg-muted"
                                  data-testid="change-request-cancel-button"
                                  onClick={() =>
                                    cancel.mutate({
                                      id: request.id,
                                      app_id: request.app_id,
                                    })
                                  }
                                >
                                  <Ban className="mr-1 size-4" />
                                  Cancel
                                </Button>
                              )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                )}
              </CardContent>
            </Card>
            {!isProjectScoped ? (
              <AgentChangeRequests canReview={canReview} enabled={authEnabled} />
            ) : null}
        </div>
      </PageShell>

      <Dialog
        open={Boolean(selectedRequestId)}
        onOpenChange={(open) => !open && setSelectedRequestId(null)}
      >
        <DialogContent data-testid="change-request-detail-dialog" className="flex max-h-[85vh] max-w-3xl flex-col border-border bg-card">
          <DialogHeader className="shrink-0">
            <DialogTitle className="pr-8 text-foreground">
              {selectedRequest?.title || "Change request"}
            </DialogTitle>
          </DialogHeader>
          {selectedRequest && (
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              <div className="space-y-5">
              <div className="grid gap-4 md:grid-cols-4">
                <div className="rounded-lg border border-border bg-card/70 p-3">
                  <p className="text-xs text-tertiary">Type</p>
                  <p className="mt-1 text-sm capitalize text-foreground">
                    {selectedRequest.request_kind}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-card/70 p-3">
                  <p className="text-xs text-tertiary">Status</p>
                  <p className="mt-1 text-sm capitalize text-foreground">
                    {selectedRequest.status}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-card/70 p-3">
                  <p className="text-xs text-tertiary">Env changes</p>
                  <p className="mt-1 text-sm text-foreground">
                    {selectedRequest.env_item_count}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-card/70 p-3">
                  <p className="text-xs text-tertiary">Secret changes</p>
                  <p className="mt-1 text-sm text-foreground">
                    {selectedRequest.secret_item_count}
                  </p>
                </div>
              </div>

              <div className="rounded-lg border border-border bg-card/70 p-4 text-sm text-muted-foreground">
                {selectedRequest.message}
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div data-testid="change-request-detail-env-items" className="rounded-lg border border-border bg-card/70 p-4">
                  <h3 className="mb-3 font-medium text-foreground">Environment Items</h3>
                  <div className="space-y-2">
                    {selectedRequest.env_items.map((item) => (
                      <div
                        key={item.id}
                        className="rounded border border-border bg-card/70 p-3 text-sm"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-foreground">{item.key}</span>
                          <Badge variant="outline" className="border-border font-normal text-foreground">
                            {item.operation}
                          </Badge>
                        </div>
                        <p className="mt-2 text-muted-foreground">
                          {item.previous_value || "empty"} →{" "}
                          {item.proposed_value || "deleted"}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
                <div data-testid="change-request-detail-secret-items" className="rounded-lg border border-border bg-card/70 p-4">
                  <h3 className="mb-3 font-medium text-foreground">Secret Items</h3>
                  <div className="space-y-2">
                    {selectedRequest.secret_items.map((item) => (
                      <div
                        key={item.id}
                        className="rounded border border-border bg-card/70 p-3 text-sm"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-foreground">{item.key}</span>
                          <Badge className="bg-red-500/10 text-red-300">
                            {item.operation}
                          </Badge>
                        </div>
                        <p className="mt-2 text-muted-foreground">
                          {item.previous_value || "empty"} →{" "}
                          {item.proposed_value || "deleted"}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {selectedRequest.status === "failed" &&
                canReview && (
                  <div className="flex justify-end">
                    <Button
                      data-testid="change-request-retry-button"
                      disabled={approve.isPending}
                      onClick={() =>
                        approve.mutate({
                          id: selectedRequest.id,
                          app_id: selectedRequest.app_id,
                        })
                      }
                    >
                      Retry apply
                    </Button>
                  </div>
                )}

              {selectedRequest.status === "pending" &&
                canReview && (
                  <div className="rounded-lg border border-yellow-800/40 bg-yellow-950/30 p-4">
                    <div className="mb-3 flex items-center gap-2 text-yellow-300">
                      <ShieldAlert className="size-4" />
                      Review decision
                    </div>
                    <Label htmlFor="change-requests-rejection-reason" className="mb-2 block text-foreground">Rejection reason *</Label>
                    <Textarea
                      id="change-requests-rejection-reason"
                      value={rejectReason}
                      onChange={(event) => setRejectReason(event.target.value)}
                      placeholder="Explain why this request is being rejected"
                      className="bg-card text-foreground"
                    />
                    <div className="mt-3 flex gap-2">
                      <Button
                        data-testid="change-request-dialog-approve-button"
                        disabled={approve.isPending}
                        onClick={() =>
                          approve.mutate({
                            id: selectedRequest.id,
                            app_id: selectedRequest.app_id,
                          })
                        }
                      >
                        <Check className="mr-2 size-4" />
                        Approve
                      </Button>
                      <Button
                        variant="outline"
                        className="border-red-700 text-red-300 hover:bg-red-950"
                        data-testid="change-request-dialog-reject-button"
                        onClick={() => {
                          if (!rejectReason.trim()) {
                            toast.error("Rejection reason is required.");
                            return;
                          }
                          reject.mutate({
                            id: selectedRequest.id,
                            rejection_reason: rejectReason.trim(),
                            app_id: selectedRequest.app_id,
                          });
                        }}
                      >
                        <X className="mr-2 size-4" />
                        Reject
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
          <DialogFooter className="shrink-0">
            <Button
              variant="outline"
              className="border-border text-foreground"
              onClick={() => setSelectedRequestId(null)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ChangeRequests;
