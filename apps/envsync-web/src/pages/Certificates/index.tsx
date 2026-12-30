import { useState, useCallback } from "react";
import {
  ShieldCheck,
  Plus,
  Ban,
  Loader2,
  CheckCircle,
  AlertCircle,
  Copy,
  Trash2,
  RefreshCcw,
} from "lucide-react";
import { toast } from "sonner";

import { api } from "@/api";
import { useCopy } from "@/hooks/useClipboard";
import { PageShell } from "@/components/PageShell";
import { runtimeConfig } from "@/utils/runtime-config";
import { EnterpriseCaPanel } from "./EnterpriseCaPanel";
import { shouldShowEnterpriseCertificateControls } from "./enterprise-controls";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const Certificates = () => {
  const { data: certificates, isLoading } = api.certificates.getCertificates();
  const { data: orgCA } = api.certificates.getOrgCA();
  const { data: rootCA } = api.certificates.getRootCA();
  const { data: users = [] } = api.users.getAllUsers();
  const { data: apps = [] } = api.applications.allApplications();
  const copy = useCopy({
    onSuccess: () => toast.success("Copied"),
    onError: () => toast.error("Could not copy CRL URL"),
  });
  const crlUrl = `${runtimeConfig.apiBaseUrl.replace(/\/$/, "")}/api/certificate/crl`;
  const showEnterpriseCa = shouldShowEnterpriseCertificateControls(runtimeConfig.dashboardVariant);

  // Init CA dialog
  const [isInitCAOpen, setIsInitCAOpen] = useState(false);
  const [caOrgName, setCAOrgName] = useState("");
  const [caDescription, setCADescription] = useState("");

  // Issue cert dialog
  const [isIssueOpen, setIsIssueOpen] = useState(false);
  const [issueEmail, setIssueEmail] = useState("");
  const [issueDescription, setIssueDescription] = useState("");
  const [issueMetadata, setIssueMetadata] = useState<{key: string, value: string}[]>([]);
  const [issuedCert, setIssuedCert] = useState<{ cert_pem: string; key_pem?: string } | null>(null);
  const [isLeafOpen, setIsLeafOpen] = useState(false);
  const [leafAppId, setLeafAppId] = useState("");
  const [leafCn, setLeafCn] = useState("");
  const [leafSans, setLeafSans] = useState("");
  const [leafCsr, setLeafCsr] = useState("");
  const [leafMode, setLeafMode] = useState<"managed" | "csr">("managed");

  // Revoke dialog
  const [isRevokeOpen, setIsRevokeOpen] = useState(false);
  const [revokeSerial, setRevokeSerial] = useState("");
  const [revokeReason, setRevokeReason] = useState(0);

  // Mutations
  const initCA = api.certificates.initOrgCA({
    onSuccess: () => {
      toast.success("Organization CA initialized successfully");
      setIsInitCAOpen(false);
      setCAOrgName("");
      setCADescription("");
    },
    onError: ({ error }) => toast.error(error.message || "Failed to initialize CA"),
  });

  const issueCert = api.certificates.issueMemberCert({
    onSuccess: ({ data }) => {
      toast.success("Member certificate issued successfully");
      setIssuedCert({ cert_pem: data.cert_pem || "", key_pem: data.key_pem || "" });
    },
    onError: ({ error }) => toast.error(error.message || "Failed to issue certificate"),
  });

  const revokeCert = api.certificates.revokeCert({
    onSuccess: () => {
      toast.success("Certificate revoked");
      setIsRevokeOpen(false);
      setRevokeSerial("");
    },
    onError: ({ error }) => toast.error(error.message || "Failed to revoke certificate"),
  });
  const renewCert = api.certificates.renewCert({
    onSuccess: ({ data }) => {
      toast.success("Certificate renewed");
      setIssuedCert({ cert_pem: data.cert_pem || "", key_pem: data.key_pem || "" });
      setIsIssueOpen(true);
    },
    onError: ({ error }) => toast.error(error.message || "Failed to renew certificate"),
  });
  const issueLeaf = api.certificates.issueLeafCert({
    onSuccess: ({ data }) => {
      toast.success("Service certificate issued");
      setIssuedCert({ cert_pem: data.cert_pem || "", key_pem: data.key_pem });
      setIsLeafOpen(false);
      setIsIssueOpen(true);
    },
    onError: ({ error }) => toast.error(error.message || "Failed to issue leaf"),
  });
  const signCsr = api.certificates.signCsr({
    onSuccess: ({ data }) => {
      toast.success("CSR signed");
      setIssuedCert({ cert_pem: data.cert_pem || "" });
      setIsLeafOpen(false);
      setIsIssueOpen(true);
    },
    onError: ({ error }) => toast.error(error.message || "Failed to sign CSR"),
  });
  const setAutoRenew = api.certificates.setAutoRenew({
    onSuccess: () => toast.success("Auto-renew updated"),
    onError: ({ error }) => toast.error(error.message || "Failed to update auto-renew"),
  });
  const rotateCert = api.certificates.rotateCert({
    onSuccess: ({ data }) => {
      toast.success("Certificate rotated");
      setIssuedCert({ cert_pem: data.cert_pem || "", key_pem: data.key_pem || "" });
      setIsIssueOpen(true);
    },
    onError: ({ error }) => toast.error(error.message || "Failed to rotate certificate"),
  });

  const handleInitCA = useCallback(() => {
    if (!caOrgName) return;
    initCA.mutate({ org_name: caOrgName, description: caDescription || undefined });
  }, [caOrgName, caDescription, initCA]);

  const handleIssue = useCallback(() => {
    if (!issueEmail) return;
    const metadataObj = issueMetadata.reduce((acc, { key, value }) => {
      if (key.trim()) acc[key.trim()] = value;
      return acc;
    }, {} as Record<string, string>);
    issueCert.mutate({
      member_email: issueEmail,
      role: "member",
      description: issueDescription || undefined,
      metadata: Object.keys(metadataObj).length > 0 ? metadataObj : undefined,
    });
  }, [issueEmail, issueDescription, issueMetadata, issueCert]);

  const handleIssueLeaf = useCallback(() => {
    if (leafMode === "csr") {
      if (!leafCsr.trim()) return;
      signCsr.mutate({
        app_id: leafAppId || undefined,
        csr_pem: leafCsr,
        ttl_days: 90,
      });
      return;
    }
    if (!leafAppId || !leafCn.trim()) return;
    issueLeaf.mutate({
      app_id: leafAppId,
      common_name: leafCn.trim(),
      sans: leafSans.split(/[\s,]+/).map((value) => value.trim()).filter(Boolean),
      ttl_days: 90,
    });
  }, [leafMode, leafCsr, leafAppId, leafCn, leafSans, signCsr, issueLeaf]);

  const handleRevoke = useCallback(() => {
    if (!revokeSerial) return;
    revokeCert.mutate({ serialHex: revokeSerial, reason: revokeReason });
  }, [revokeSerial, revokeReason, revokeCert]);

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "active":
        return <Badge variant="outline" className="border-border font-normal text-accent-ink">Active</Badge>;
      case "revoked":
        return <Badge variant="destructive">Revoked</Badge>;
      case "expired":
        return <Badge className="bg-yellow-600">Expired</Badge>;
      case "superseded":
        return <Badge className="bg-blue-600">Superseded</Badge>;
      default:
        return <Badge variant="secondary">{status}</Badge>;
    }
  };

  const daysUntil = (iso?: string | null) => {
    if (!iso) return null;
    return Math.ceil((new Date(iso).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  };

  const downloadChain = () => {
    const parts = [orgCA && "cert_pem" in orgCA ? orgCA.cert_pem : "", rootCA?.cert_pem]
      .filter(Boolean)
      .join("\n");
    if (!parts) return;
    const blob = new Blob([parts], { type: "application/x-pem-file" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "envsync-ca-chain.pem";
    a.click();
    URL.revokeObjectURL(url);
  };

  const getTypeBadge = (type: string) => {
    return type === "org_ca"
      ? <Badge className="bg-blue-600">CA</Badge>
      : type === "leaf"
        ? <Badge variant="outline">Service</Badge>
        : <Badge variant="outline" className="border-border text-muted-foreground">Member</Badge>;
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const hasCA = orgCA && !("error" in orgCA);
  const certificateRows = certificates || [];

  return (
    <div className="animate-page-enter space-y-6">
      <PageShell
        title="Certificates"
        icon={ShieldCheck}
        actions={<div className="flex gap-2">
          {hasCA && (
            <>
            <Dialog open={isIssueOpen} onOpenChange={(open) => { setIsIssueOpen(open); if (!open) setIssuedCert(null); }}>
              <DialogTrigger asChild>
                <Button  data-testid="certificate-issue-button">
                  <Plus className="w-4 h-4 mr-2" /> Issue Certificate
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle className="text-foreground">Issue Member Certificate</DialogTitle>
                  <DialogDescription className="text-muted-foreground">Issue a new certificate signed by the org CA</DialogDescription>
                </DialogHeader>
                {!issuedCert ? (
                  <div className="space-y-4">
                    <div>
                      <Label htmlFor="certificates-member-email" className="text-muted-foreground">Member Email *</Label>
                      <Input
                        id="certificates-member-email"
                        list="certificate-user-emails"
                        value={issueEmail}
                        onChange={(e) => setIssueEmail(e.target.value)}
                        className="bg-muted text-foreground"
                        placeholder="user@example.com"
                      />
                      <datalist id="certificate-user-emails">
                        {users.map((user) => (
                          <option key={user.id} value={user.email}>
                            {user.full_name || user.email}
                          </option>
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <p className="text-xs text-tertiary mt-1">
                        Certificates can only be issued to existing organization users. Their current org role is resolved automatically by the backend.
                      </p>
                    </div>
                    <div>
                      <Label htmlFor="certificates-description" className="text-muted-foreground">Description</Label>
                      <Input id="certificates-description" value={issueDescription} onChange={(e) => setIssueDescription(e.target.value)} className="bg-muted text-foreground" />
                    </div>
                    <div>
                      <Label className="text-muted-foreground">Metadata (optional)</Label>
                      <div className="space-y-2 mt-1">
                        {issueMetadata.map((entry, idx) => (
                          <div key={idx} className="flex gap-2">
                            <Input
                              aria-label={`Metadata key ${idx + 1}`}
                              value={entry.key}
                              onChange={(e) => {
                                const updated = [...issueMetadata];
                                updated[idx].key = e.target.value;
                                setIssueMetadata(updated);
                              }}
                              className="bg-muted text-foreground flex-1"
                              placeholder="Key"
                            />
                            <Input
                              aria-label={`Metadata value ${idx + 1}`}
                              value={entry.value}
                              onChange={(e) => {
                                const updated = [...issueMetadata];
                                updated[idx].value = e.target.value;
                                setIssueMetadata(updated);
                              }}
                              className="bg-muted text-foreground flex-1"
                              placeholder="Value"
                            />
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Remove metadata ${entry.key || idx + 1}`}
                              className="text-red-400 hover:text-red-300 px-2"
                              onClick={() => setIssueMetadata(issueMetadata.filter((_, i) => i !== idx))}
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </div>
                        ))}
                        <Button
                          variant="outline"
                          size="sm"
                          className="border-border text-muted-foreground hover:bg-muted"
                          onClick={() => setIssueMetadata([...issueMetadata, { key: "", value: "" }])}
                        >
                          <Plus className="w-3 h-3 mr-1" /> Add metadata
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 text-accent-ink">
                      <CheckCircle className="w-5 h-5" />
                      <span className="font-medium">Certificate issued successfully</span>
                    </div>
                    <div>
                      <Label htmlFor="certificates-certificate-pem" className="text-muted-foreground">Certificate PEM</Label>
                      <Textarea id="certificates-certificate-pem" value={issuedCert.cert_pem} readOnly className="min-h-[80px] bg-card font-mono text-xs text-foreground" />
                      <Button variant="ghost" size="sm" className="mt-1 text-muted-foreground" onClick={() => { navigator.clipboard.writeText(issuedCert.cert_pem); toast.success("Copied!"); }}>
                        <Copy className="w-3 h-3 mr-1" /> Copy Certificate
                      </Button>
                    </div>
                    <div>
                      <Label htmlFor="certificates-private-key-pem" className="text-muted-foreground">Private Key PEM</Label>
                      <Textarea id="certificates-private-key-pem" value={issuedCert.key_pem} readOnly className="bg-card text-yellow-400 min-h-[80px] font-mono text-xs" />
                      <Button variant="ghost" size="sm" className="mt-1 text-muted-foreground" onClick={() => { navigator.clipboard.writeText(issuedCert.key_pem); toast.success("Copied!"); }}>
                        <Copy className="w-3 h-3 mr-1" /> Copy Key
                      </Button>
                    </div>
                    <div className="p-3 rounded-lg bg-yellow-900/30 border border-yellow-700">
                      <div className="flex items-center gap-2 text-yellow-400 text-sm">
                        <AlertCircle className="w-4 h-4" />
                        Save the private key now. It cannot be retrieved later.
                      </div>
                    </div>
                  </div>
                )}
                <DialogFooter>
                  {!issuedCert ? (
                    <>
                      <Button variant="outline" onClick={() => setIsIssueOpen(false)} disabled={issueCert.isPending}>
                        Cancel
                      </Button>
                      <Button onClick={handleIssue} disabled={issueCert.isPending}>
                        {issueCert.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                        {issueCert.isPending ? "Issuing..." : "Issue"}
                      </Button>
                    </>
                  ) : (
                    <Button onClick={() => { setIsIssueOpen(false); setIssuedCert(null); setIssueEmail(""); setIssueDescription(""); setIssueMetadata([]); }} variant="outline">
                      Done
                    </Button>
                  )}
                </DialogFooter>
              </DialogContent>
            </Dialog>
            <Dialog open={isLeafOpen} onOpenChange={(isOpen) => { setIsLeafOpen(isOpen); if (!isOpen) { setLeafCsr(""); setLeafCn(""); } }}>
              <DialogTrigger asChild>
                <Button variant="outline" data-testid="certificate-issue-leaf-button">
                  <Plus className="w-4 h-4 mr-2" /> Issue service cert
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Issue service certificate</DialogTitle>
                  <DialogDescription>Project leaf for TLS/mTLS. Key is shown once, or sign your CSR.</DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                  <div className="flex gap-2">
                    <Button type="button" variant={leafMode === "managed" ? "default" : "outline"} size="sm" onClick={() => setLeafMode("managed")}>
                      Managed key
                    </Button>
                    <Button type="button" variant={leafMode === "csr" ? "default" : "outline"} size="sm" onClick={() => setLeafMode("csr")}>
                      Sign CSR
                    </Button>
                  </div>
                  <div>
                    <Label htmlFor="certificates-project">Project</Label>
                    <select
                      id="certificates-project"
                      className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={leafAppId}
                      onChange={(event) => setLeafAppId(event.target.value)}
                    >
                      <option value="">Select project</option>
                      {apps.map((app) => (
                        <option key={app.id} value={app.id}>{app.name}</option>
                      ))}
                    </select>
                  </div>
                  {leafMode === "managed" ? (
                    <>
                      <div>
                        <Label htmlFor="certificates-common-name">Common name</Label>
                        <Input id="certificates-common-name" value={leafCn} onChange={(event) => setLeafCn(event.target.value)} placeholder="api.internal" />
                      </div>
                      <div>
                        <Label htmlFor="certificates-sans">SANs (comma-separated)</Label>
                        <Input id="certificates-sans" value={leafSans} onChange={(event) => setLeafSans(event.target.value)} placeholder="api.internal, 10.0.0.4" />
                      </div>
                    </>
                  ) : (
                    <div>
                      <Label htmlFor="certificates-csr-pem">CSR PEM</Label>
                      <Textarea id="certificates-csr-pem" value={leafCsr} onChange={(event) => setLeafCsr(event.target.value)} className="min-h-32 font-mono text-xs" />
                    </div>
                  )}
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setIsLeafOpen(false)}>Cancel</Button>
                  <Button onClick={handleIssueLeaf} disabled={issueLeaf.isPending || signCsr.isPending}>
                    {(issueLeaf.isPending || signCsr.isPending) && <Loader2 className="mr-2 size-4 animate-spin" />}
                    {leafMode === "csr" ? "Sign" : "Issue"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            </>
          )}
        </div>}
      >

      <Tabs defaultValue="inventory" className="space-y-4">
        <TabsList data-testid="certificates-tabs" className="h-auto bg-transparent p-0">
          <TabsTrigger data-testid="certificates-tab-inventory" value="inventory" className="rounded-xl text-muted-foreground data-[state=active]:bg-accent data-[state=active]:text-foreground">
            Inventory
          </TabsTrigger>
          <TabsTrigger data-testid="certificates-tab-issue" value="issue" className="rounded-xl text-muted-foreground data-[state=active]:bg-accent data-[state=active]:text-foreground">
            Issue
          </TabsTrigger>
          <TabsTrigger data-testid="certificates-tab-ca" value="ca" className="rounded-xl text-muted-foreground data-[state=active]:bg-accent data-[state=active]:text-foreground">
            CA
          </TabsTrigger>
        </TabsList>

      <TabsContent value="ca" className="mt-0">
      <Card className="bg-card text-card-foreground border-border">
        <CardHeader>
          <CardTitle className="text-foreground flex items-center">
            <ShieldCheck className="mr-2 size-5 text-muted-foreground" />
            Organization CA
          </CardTitle>
        </CardHeader>
        <CardContent>
          {hasCA ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <CheckCircle className="size-5 text-muted-foreground" />
                  <span className="text-foreground font-medium">{orgCA.subject_cn}</span>
                  {getStatusBadge(orgCA.status)}
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  Serial {orgCA.serial_hex.slice(0, 12)}
                  {orgCA.not_after ? ` · expires ${new Date(orgCA.not_after).toLocaleDateString()}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => copy.mutate(crlUrl)}>
                  <Copy className="mr-2 size-3.5" />
                  Copy CRL URL
                </Button>
                <Button variant="outline" size="sm" onClick={downloadChain}>
                  Download chain
                </Button>
              </div>
            </div>
          ) : (
            <div className="text-center py-6">
              <ShieldCheck className="w-10 h-10 text-muted-foreground mx-auto mb-3" />
              <p className="text-muted-foreground mb-3">Organization CA not initialized</p>
              <Dialog open={isInitCAOpen} onOpenChange={setIsInitCAOpen}>
                <DialogTrigger asChild>
                  <Button >
                    Initialize CA
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle className="text-foreground">Initialize Organization CA</DialogTitle>
                    <DialogDescription className="text-muted-foreground">Create an intermediate CA for your organization</DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4">
                    <div>
                      <Label htmlFor="certificates-organization-name" className="text-muted-foreground">Organization Name *</Label>
                      <Input id="certificates-organization-name" value={caOrgName} onChange={(e) => setCAOrgName(e.target.value)} className="bg-muted text-foreground" placeholder="My Organization" />
                    </div>
                    <div>
                      <Label htmlFor="certificates-description-2" className="text-muted-foreground">Description</Label>
                      <Input id="certificates-description-2" value={caDescription} onChange={(e) => setCADescription(e.target.value)} className="bg-muted text-foreground" />
                    </div>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setIsInitCAOpen(false)} disabled={initCA.isPending}>
                      Cancel
                    </Button>
                    <Button onClick={handleInitCA} disabled={initCA.isPending}>
                      {initCA.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                      {initCA.isPending ? "Initializing..." : "Initialize"}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>
          )}
        </CardContent>
      </Card>
      {showEnterpriseCa ? <div className="mt-4"><EnterpriseCaPanel /></div> : null}
      </TabsContent>

      <TabsContent value="issue" className="mt-0">
        <Card className="bg-card">
          <CardHeader>
            <CardTitle>Issue</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Use <span className="text-foreground">Issue Certificate</span> for members or{" "}
            <span className="text-foreground">Issue service cert</span> for project leaves and CSRs.
            {hasCA ? "" : " Initialize the organization CA on the CA tab first."}
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="inventory" className="mt-0">
      <Card className="bg-card text-card-foreground border-border">
        <CardHeader>
          <CardTitle className="text-foreground flex items-center">
            Certificates
            {certificates && certificates.length > 0 && (
              <Badge variant="secondary" className="ml-2">{certificates.length}</Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!certificates || certificates.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {hasCA ? "No certificates issued yet." : "Initialize the org CA first."}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left text-muted-foreground text-sm font-medium py-3 px-4">Subject</th>
                    <th className="text-left text-muted-foreground text-sm font-medium py-3 px-4">Type</th>
                    <th className="text-left text-muted-foreground text-sm font-medium py-3 px-4">Serial</th>
                    <th className="text-left text-muted-foreground text-sm font-medium py-3 px-4">Status</th>
                    <th className="text-left text-muted-foreground text-sm font-medium py-3 px-4">Expires</th>
                    <th className="text-right text-muted-foreground text-sm font-medium py-3 px-4">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {certificates.map((cert) => (
                    <tr key={cert.id} className="border-b border-border hover:bg-muted/50 transition-colors">
                      <td className="py-3 px-4">
                        <div className="text-foreground font-medium">{cert.subject_cn}</div>
                        {cert.subject_email && (
                          <div className="text-tertiary text-xs">{cert.subject_email}</div>
                        )}
                      </td>
                      <td className="py-3 px-4">{getTypeBadge(cert.cert_type)}</td>
                      <td className="py-3 px-4">
                        <code className="text-muted-foreground text-xs bg-card px-2 py-1 rounded font-mono">
                          {cert.serial_hex.slice(0, 12)}
                        </code>
                      </td>
                      <td className="py-3 px-4">{getStatusBadge(cert.status)}</td>
                      <td className="py-3 px-4 text-sm">
                        {(() => {
                          const days = daysUntil(cert.not_after);
                          if (days == null) return <span className="text-muted-foreground">—</span>;
                          const label = new Date(cert.not_after as string).toLocaleDateString();
                          if (days < 0) return <span className="text-destructive-text">{label}</span>;
                          if (days <= 30) return <span className="text-amber-400">{label} ({days}d)</span>;
                          return <span className="text-muted-foreground">{label}</span>;
                        })()}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex justify-end gap-1">
                          {showEnterpriseCa && cert.status === "active" && cert.cert_type === "leaf" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className={(cert as { auto_renew?: boolean }).auto_renew ? "text-accent-ink" : "text-muted-foreground"}
                              data-testid="certificate-auto-renew-button"
                              onClick={() =>
                                setAutoRenew.mutate({
                                  id: cert.id,
                                  auto_renew: !(cert as { auto_renew?: boolean }).auto_renew,
                                })
                              }
                              title="Toggle auto-renew"
                            >
                              Auto
                            </Button>
                          )}
                          {cert.status === "active" && cert.cert_type !== "org_ca" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-blue-400 hover:text-blue-300"
                              data-testid="certificate-renew-button"
                              onClick={() => renewCert.mutate({ id: cert.id, revoke_previous: true })}
                              title="Renew"
                            >
                              <RefreshCcw className="w-4 h-4" />
                            </Button>
                          )}
                          {cert.status === "active" && cert.cert_type !== "org_ca" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-cyan-400 hover:text-cyan-300"
                              data-testid="certificate-rotate-button"
                              onClick={() => rotateCert.mutate({ id: cert.id, revoke_previous: true, reason: 4 })}
                              title="Rotate"
                            >
                              <ShieldCheck className="w-4 h-4" />
                            </Button>
                          )}
                          {cert.status === "active" && cert.cert_type !== "org_ca" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-red-400 hover:text-red-300"
                              data-testid="certificate-revoke-button"
                              onClick={() => {
                                setRevokeSerial(cert.serial_hex);
                                setIsRevokeOpen(true);
                              }}
                              title="Revoke"
                            >
                              <Ban className="w-4 h-4" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
      </TabsContent>
      </Tabs>

      {/* Revoke Dialog */}
      <Dialog open={isRevokeOpen} onOpenChange={setIsRevokeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-foreground">Revoke Certificate</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              This action cannot be undone. Serial: <code className="font-mono">{revokeSerial}</code>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="certificates-reason-code" className="text-muted-foreground">Reason Code (RFC 5280) *</Label>
              <Input
                id="certificates-reason-code"
                type="number"
                min={0}
                max={10}
                value={revokeReason}
                onChange={(e) => setRevokeReason(parseInt(e.target.value) || 0)}
                className="bg-muted text-foreground"
              />
              <p className="text-xs text-tertiary mt-1">0=unspecified, 1=keyCompromise, 3=affiliationChanged, 4=superseded, 5=cessationOfOperation</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsRevokeOpen(false)}>Cancel</Button>
            <Button onClick={handleRevoke} disabled={revokeCert.isPending} variant="destructive">
              {revokeCert.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Revoke
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      </PageShell>
    </div>
  );
};

export default Certificates;
