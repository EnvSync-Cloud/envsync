import { useState } from "react";
import { toast } from "sonner";
import { FileKey, Plus, RefreshCw, ShieldOff } from "lucide-react";

import { isEnterpriseUiEnabled } from "../api/client";
import {
  useAcmeCertificates,
  useAcmeEabKeys,
  useCreateAcmeEab,
  useRevokeAcmeCertificate,
  type AcmeEabCreated,
  type AcmeIssuedCertificate,
} from "../api/ee-workloads";
import { EnterprisePageFrame } from "../components/EnterprisePageFrame";
import { Badge } from "@shell/components/ui/badge";
import { Button } from "@shell/components/ui/button";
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

/**
 * Internal ACME External Account Binding credentials and issued certificates.
 * Route: /organisation/acme
 *
 * The HMAC secret is shown only in the create response. It is never logged.
 */
export default function OrgAcmeEab() {
  const enabled = isEnterpriseUiEnabled();
  const { data: keys = [], isLoading, isError, error, refetch, isFetching } = useAcmeEabKeys();
  const certificates = useAcmeCertificates();
  const createEab = useCreateAcmeEab();
  const revokeCert = useRevokeAcmeCertificate();
  const [created, setCreated] = useState<AcmeEabCreated | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<AcmeIssuedCertificate | null>(null);

  const onCreate = async () => {
    try {
      const eab = await createEab.mutateAsync();
      setCreated(eab);
      toast.success("EAB credentials created. Copy the HMAC key now; it is not shown again.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create EAB credentials.");
    }
  };

  const createdAt = (value: string) => {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
  };

  const onConfirmRevoke = async () => {
    if (!revokeTarget) return;
    try {
      await revokeCert.mutateAsync({ id: revokeTarget.id, reason: 0 });
      toast.success("Certificate revoked.");
      setRevokeTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to revoke certificate.");
    }
  };

  const issued = certificates.data ?? [];

  return (
    <EnterprisePageFrame
      title="Internal ACME"
      description="External Account Binding for this organization's internal ACME directory. Names under *.internal and names that contain the organization slug skip RFC 8555 challenges and start ready. Operators can revoke issued certificates here; ACME clients can POST to the directory revokeCert URL."
      icon={<FileKey className="size-7" />}
      enabled={enabled}
      isError={isError || certificates.isError}
      error={error ?? certificates.error}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void refetch();
              void certificates.refetch();
            }}
            disabled={isFetching || certificates.isFetching}
          >
            <RefreshCw className={`size-4 ${isFetching || certificates.isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => void onCreate()} disabled={createEab.isPending} data-testid="create-acme-eab">
            <Plus className="size-4" />
            Create EAB
          </Button>
        </div>
      }
    >
      {created ? (
        <article
          className="space-y-3 rounded-xl border border-status-warning/45 bg-status-warning/10 p-4 text-sm text-foreground"
          data-testid="acme-eab-secret-once"
        >
          <p className="font-medium text-foreground">HMAC key shown once</p>
          <p className="text-muted-foreground">Copy this key now. EnvSync does not display it again.</p>
          <dl className="space-y-2 font-mono text-xs">
            <div>
              <dt className="text-muted-foreground">kid</dt>
              <dd>
                <code
                  className="mt-1 block break-all rounded-md border border-border bg-background px-2 py-1.5 text-foreground"
                  data-testid="acme-eab-created-kid"
                >
                  {created.kid}
                </code>
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">hmac_key</dt>
              <dd>
                <code
                  className="mt-1 block break-all rounded-md border border-border bg-background px-2 py-1.5 text-foreground"
                  data-testid="acme-eab-created-hmac"
                >
                  {created.hmac_key}
                </code>
              </dd>
            </div>
          </dl>
          <Button
            variant="secondary"
            size="sm"
            className="bg-secondary text-secondary-foreground"
            onClick={() => setCreated(null)}
          >
            I copied the key
          </Button>
        </article>
      ) : null}

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-medium text-foreground">EAB key ids</h2>
          <p className="text-sm text-muted-foreground">HMAC secrets are never listed after create.</p>
        </div>
        {keys.length === 0 && !isLoading ? (
          <p className="text-sm text-muted-foreground">No EAB key ids yet.</p>
        ) : (
          keys.map((item) => (
            <article
              key={item.id}
              className="rounded-xl border border-border bg-card p-4"
              data-testid={`acme-eab-${item.id}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-mono text-sm text-foreground">{item.kid}</h2>
                <Badge variant="outline">kid</Badge>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Created {createdAt(String(item.created_at))}</p>
            </article>
          ))
        )}
      </section>

      <section className="space-y-3" data-testid="acme-certificates">
        <div>
          <h2 className="text-lg font-medium text-foreground">Issued certificates</h2>
          <p className="text-sm text-muted-foreground">
            Revocation updates the certificate store and miniKMS CRL. Already-revoked certificates stay listed.
          </p>
        </div>
        {issued.length === 0 && !certificates.isLoading ? (
          <p className="text-sm text-muted-foreground">No ACME certificates issued yet.</p>
        ) : (
          issued.map((cert) => {
            const names = cert.identifiers.map((item) => item.value).join(", ") || "—";
            const revoked = cert.status === "revoked";
            return (
              <article
                key={cert.id}
                className="space-y-3 rounded-xl border border-border bg-card p-4"
                data-testid={`acme-cert-${cert.id}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-mono text-sm text-foreground">{cert.serial_hex ?? cert.id}</h3>
                      <Badge variant={revoked ? "secondary" : "outline"}>{revoked ? "Revoked" : "Valid"}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">{names}</p>
                    <p className="text-xs text-muted-foreground">
                      Issued {createdAt(String(cert.created_at))}
                      {cert.not_after ? ` · expires ${createdAt(String(cert.not_after))}` : ""}
                      {revoked && cert.revoked_at ? ` · revoked ${createdAt(String(cert.revoked_at))}` : ""}
                    </p>
                  </div>
                  {!revoked ? (
                    <Button
                      variant="outline"
                      size="sm"
                      className="border-destructive/40 text-destructive-text hover:bg-destructive/10 hover:text-destructive-text"
                      disabled={revokeCert.isPending}
                      onClick={() => setRevokeTarget(cert)}
                      data-testid={`acme-cert-revoke-${cert.id}`}
                    >
                      <ShieldOff className="size-4" />
                      Revoke
                    </Button>
                  ) : null}
                </div>
              </article>
            );
          })
        )}
      </section>

      <AlertDialog open={Boolean(revokeTarget)} onOpenChange={(open) => !open && setRevokeTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke this certificate?</AlertDialogTitle>
            <AlertDialogDescription>
              {revokeTarget
                ? `This revokes serial ${revokeTarget.serial_hex ?? revokeTarget.id}. Clients that check CRL or OCSP will treat it as untrusted.`
                : "This cannot be undone."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void onConfirmRevoke()}>Revoke</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </EnterprisePageFrame>
  );
}
