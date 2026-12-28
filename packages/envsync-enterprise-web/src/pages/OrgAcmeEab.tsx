import { useState } from "react";
import { toast } from "sonner";
import { FileKey, Plus, RefreshCw } from "lucide-react";

import { isEnterpriseUiEnabled } from "../api/client";
import { useAcmeEabKeys, useCreateAcmeEab, type AcmeEabCreated } from "../api/ee-workloads";
import { EnterprisePageFrame } from "../components/EnterprisePageFrame";
import { Badge } from "@shell/components/ui/badge";
import { Button } from "@shell/components/ui/button";

/**
 * Internal ACME External Account Binding credentials.
 * Route: /organisation/acme
 *
 * The HMAC secret is shown only in the create response. It is never logged.
 */
export default function OrgAcmeEab() {
  const enabled = isEnterpriseUiEnabled();
  const { data: keys = [], isLoading, isError, error, refetch, isFetching } = useAcmeEabKeys();
  const createEab = useCreateAcmeEab();
  const [created, setCreated] = useState<AcmeEabCreated | null>(null);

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

  return (
    <EnterprisePageFrame
      title="Internal ACME"
      description="External Account Binding for this organization's internal ACME directory. Names under *.internal and names that contain the organization slug skip RFC 8555 challenges and start ready. Certificate revocation is not offered."
      icon={<FileKey className="size-7" />}
      enabled={enabled}
      isError={isError}
      error={error}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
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
          className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"
          data-testid="acme-eab-secret-once"
        >
          <p className="font-medium">HMAC key shown once</p>
          <p>Copy this key now. EnvSync does not display it again.</p>
          <dl className="space-y-1 font-mono text-xs">
            <div>
              <dt className="text-amber-800">kid</dt>
              <dd data-testid="acme-eab-created-kid">{created.kid}</dd>
            </div>
            <div>
              <dt className="text-amber-800">hmac_key</dt>
              <dd data-testid="acme-eab-created-hmac">{created.hmac_key}</dd>
            </div>
          </dl>
          <Button variant="outline" size="sm" onClick={() => setCreated(null)}>
            I copied the key
          </Button>
        </article>
      ) : null}

      <div className="space-y-3">
        {keys.length === 0 && !isLoading ? (
          <p className="text-sm text-muted-foreground">No EAB key ids yet.</p>
        ) : (
          keys.map((item) => (
            <article
              key={item.id}
              className="rounded-xl border border-border bg-card/60 p-4"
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
      </div>
    </EnterprisePageFrame>
  );
}
