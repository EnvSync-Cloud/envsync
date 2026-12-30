import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { api } from "@/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export function EnterpriseCaPanel() {
  const { data: envTypes = [] } = api.certificates.getEnvTypes();
  const [orgName, setOrgName] = useState("");
  const [csrPem, setCsrPem] = useState("");
  const [certPem, setCertPem] = useState("");
  const [chainPem, setChainPem] = useState("");
  const [importChainPem, setImportChainPem] = useState("");
  const [envTypeId, setEnvTypeId] = useState("");
  const [envCaName, setEnvCaName] = useState("");

  const createCsr = api.certificates.createOrgCaCsr({
    onSuccess: ({ data }) => {
      const pem = typeof data?.csr_pem === "string" ? data.csr_pem : "";
      setCsrPem(pem);
      toast.success("CSR created. Sign it with the offline root, then install.");
    },
    onError: ({ error }) => toast.error(error.message || "Could not create the CA CSR"),
  });
  const installCa = api.certificates.installOrgCa({
    onSuccess: () => toast.success("Organization CA installed"),
    onError: ({ error }) => toast.error(error.message || "Could not install the CA"),
  });
  const importChain = api.certificates.importCertificateChain({
    onSuccess: () => {
      toast.success("Certificate chain imported");
      setImportChainPem("");
    },
    onError: ({ error }) => toast.error(error.message || "Could not import the chain"),
  });
  const labelEnvCa = api.certificates.labelEnvironmentCa({
    onSuccess: () => toast.success("Environment CA labeled"),
    onError: ({ error }) => toast.error(error.message || "Could not label the environment CA"),
  });

  return (
    <Card className="bg-card text-card-foreground border-border" data-testid="certificate-enterprise-ca">
      <CardHeader>
        <CardTitle className="text-foreground">Enterprise CA</CardTitle>
      </CardHeader>
      <CardContent className="space-y-8">
        <section className="space-y-3">
          <h3 className="text-sm font-medium text-foreground">Offline-root CSR</h3>
          <p className="text-sm text-muted-foreground">
            Keep the private key in EnvSync. Sign this CSR with your offline root, then install the certificate.
          </p>
          <div className="space-y-2">
            <Label htmlFor="enterprise-ca-panel-organization-name">Organization name</Label>
            <Input
              id="enterprise-ca-panel-organization-name"
              value={orgName}
              onChange={(event) => setOrgName(event.target.value)}
              placeholder="My Organization"
              data-testid="certificate-ca-csr-org-name"
            />
          </div>
          <Button
            type="button"
            onClick={() => {
              if (!orgName.trim()) return;
              createCsr.mutate({ org_name: orgName.trim() });
            }}
            disabled={createCsr.isPending || !orgName.trim()}
            data-testid="certificate-ca-csr-button"
          >
            {createCsr.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
            Generate CSR
          </Button>
          {csrPem ? (
            <div className="space-y-2">
              <Label htmlFor="enterprise-ca-panel-csr-pem">CSR PEM</Label>
              <Textarea id="enterprise-ca-panel-csr-pem" value={csrPem} readOnly className="min-h-32 font-mono text-xs" />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void navigator.clipboard.writeText(csrPem).then(
                    () => toast.success("CSR copied"),
                    () => toast.error("Could not copy the CSR"),
                  );
                }}
              >
                Copy CSR
              </Button>
            </div>
          ) : null}
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-medium text-foreground">Install signed CA</h3>
          <div className="space-y-2">
            <Label htmlFor="enterprise-ca-panel-signed-certificate-pem">Signed certificate PEM</Label>
            <Textarea
              id="enterprise-ca-panel-signed-certificate-pem"
              value={certPem}
              onChange={(event) => setCertPem(event.target.value)}
              className="min-h-32 font-mono text-xs"
              placeholder="-----BEGIN CERTIFICATE-----"
              data-testid="certificate-ca-install-cert"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="enterprise-ca-panel-chain-pem">Chain PEM (optional)</Label>
            <Textarea
              id="enterprise-ca-panel-chain-pem"
              value={chainPem}
              onChange={(event) => setChainPem(event.target.value)}
              className="min-h-24 font-mono text-xs"
            />
          </div>
          <Button
            type="button"
            onClick={() => {
              if (!certPem.trim()) return;
              installCa.mutate({
                cert_pem: certPem.trim(),
                chain_pem: chainPem.trim() || undefined,
              });
            }}
            disabled={installCa.isPending || !certPem.trim()}
            data-testid="certificate-ca-install-button"
          >
            {installCa.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
            Install CA
          </Button>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-medium text-foreground">Import chain</h3>
          <div className="space-y-2">
            <Label htmlFor="enterprise-ca-panel-chain-pem-2">Chain PEM</Label>
            <Textarea
              id="enterprise-ca-panel-chain-pem-2"
              value={importChainPem}
              onChange={(event) => setImportChainPem(event.target.value)}
              className="min-h-24 font-mono text-xs"
              data-testid="certificate-ca-import-chain"
            />
          </div>
          <Button
            type="button"
            onClick={() => {
              if (!importChainPem.trim()) return;
              importChain.mutate({ chain_pem: importChainPem.trim() });
            }}
            disabled={importChain.isPending || !importChainPem.trim()}
            data-testid="certificate-ca-import-button"
          >
            {importChain.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
            Import chain
          </Button>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-medium text-foreground">Environment CA</h3>
          <p className="text-sm text-muted-foreground">
            Record an environment-scoped CA label. Leaves stay signed by the organization intermediate.
          </p>
          <div className="space-y-2">
            <Label htmlFor="enterprise-ca-panel-environment">Environment</Label>
            <select
              id="enterprise-ca-panel-environment"
              className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={envTypeId}
              onChange={(event) => setEnvTypeId(event.target.value)}
              data-testid="certificate-ca-env-type"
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
            <Label htmlFor="enterprise-ca-panel-label">Label (optional)</Label>
            <Input id="enterprise-ca-panel-label" value={envCaName} onChange={(event) => setEnvCaName(event.target.value)} />
          </div>
          <Button
            type="button"
            onClick={() => {
              if (!envTypeId) return;
              labelEnvCa.mutate({
                env_type_id: envTypeId,
                name: envCaName.trim() || undefined,
              });
            }}
            disabled={labelEnvCa.isPending || !envTypeId}
            data-testid="certificate-ca-env-button"
          >
            {labelEnvCa.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
            Label environment CA
          </Button>
        </section>
      </CardContent>
    </Card>
  );
}
