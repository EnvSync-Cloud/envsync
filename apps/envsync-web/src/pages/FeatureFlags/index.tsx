import { ExternalLink, Flag, Info, TriangleAlert } from "lucide-react";

import {
  featureFlags,
  type FeatureFlagDefinition,
} from "@/api/feature-flags.api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PageError } from "@/components/ui/page-error";
import { PageLoader } from "@/components/ui/page-loader";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

function StateBadge({ enabled, degraded }: { enabled: boolean; degraded: boolean }) {
  if (degraded) {
    return (
      <Badge variant="secondary" className="gap-1 font-medium">
        <TriangleAlert className="h-3 w-3" />
        Default (off)
      </Badge>
    );
  }
  return enabled ? (
    <Badge className="gap-1 font-medium">
      <span className="h-1.5 w-1.5 rounded-full bg-primary-foreground" />
      On
    </Badge>
  ) : (
    <Badge variant="secondary" className="font-medium">
      Off
    </Badge>
  );
}

function KindBadge({ kind }: { kind: FeatureFlagDefinition["kind"] }) {
  return kind === "multivariate" ? (
    <Badge variant="outline" className="font-medium">
      Multivariate
    </Badge>
  ) : (
    <Badge variant="outline" className="font-medium">
      Boolean
    </Badge>
  );
}

function VariantChips({ flag }: { flag: FeatureFlagDefinition }) {
  if (flag.kind !== "multivariate" || flag.variants.length === 0) {
    return <span className="text-sm text-muted-foreground">—</span>;
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {flag.variants.map((variant) => (
        <span
          key={variant}
          className={cn(
            "rounded-full border px-2 py-0.5 text-xs",
            variant === flag.default_variant
              ? "border-primary/40 bg-primary/10 text-foreground"
              : "border-border text-muted-foreground",
          )}
        >
          {variant}
          {variant === flag.default_variant ? " · default" : ""}
        </span>
      ))}
    </div>
  );
}

export const FeatureFlags = () => {
  const {
    data,
    isLoading,
    isError,
    refetch,
  } = featureFlags.getAdminFeatureFlags();

  const flags = data?.flags ?? [];
  const degraded = data?.degraded ?? false;
  const adminUrl = data?.admin_url ?? "";

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Flag className="h-6 w-6 text-primary" />
            <h1 className="text-2xl font-semibold tracking-tight">Feature flags</h1>
          </div>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Flags come from your self-hosted Flagsmith service and are evaluated per
            organization and user. This page is read-only — flags are changed in the
            Flagsmith admin. Feature flags never change plan or entitlement gating.
          </p>
        </div>
        {adminUrl ? (
          <Button asChild variant="outline" className="shrink-0 gap-2">
            <a href={adminUrl} target="_blank" rel="noreferrer noopener">
              Open Flagsmith admin
              <ExternalLink className="h-4 w-4" />
            </a>
          </Button>
        ) : null}
      </div>

      {degraded ? (
        <div className="flex items-start gap-3 rounded-lg border border-border bg-muted/40 px-4 py-3">
          <Info className="mt-0.5 h-4 w-4 text-muted-foreground" />
          <div className="flex flex-col gap-0.5">
            <span className="text-sm font-medium">
              Flag service unreachable — showing defaults
            </span>
            <span className="text-sm text-muted-foreground">
              Every flag is off while Flagsmith is unreachable. The dashboard keeps
              working and will pick up live values when the service is back.
            </span>
          </div>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Flags</CardTitle>
          <CardDescription>
            {isLoading
              ? "Loading flags…"
              : `${flags.length} flag${flags.length === 1 ? "" : "s"} in this environment`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex flex-col gap-3">
              {[0, 1, 2].map((row) => (
                <div key={row} className="flex items-center gap-4">
                  <div className="h-4 w-48 animate-pulse rounded bg-muted" />
                  <div className="h-4 w-16 animate-pulse rounded bg-muted" />
                  <div className="h-4 w-24 animate-pulse rounded bg-muted" />
                </div>
              ))}
            </div>
          ) : isError ? (
            <PageError
              title="Could not load flags"
              message="The flag list could not be loaded. Feature flags stay at their defaults until it does."
              onRetry={() => void refetch()}
              className="min-h-[240px]"
            />
          ) : flags.length === 0 ? (
            <div className="flex min-h-[200px] flex-col items-center justify-center gap-2 text-center">
              <Flag className="h-8 w-8 text-muted-foreground" />
              <span className="text-sm font-medium">No flags yet</span>
              <span className="max-w-sm text-sm text-muted-foreground">
                Create your first flag in the Flagsmith admin and it will show up here.
              </span>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Flag</TableHead>
                  <TableHead>State</TableHead>
                  <TableHead>Kind</TableHead>
                  <TableHead>Variants</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {flags.map((flag) => (
                  <TableRow key={flag.key}>
                    <TableCell>
                      <div className="flex flex-col gap-0.5">
                        <span className="font-medium">{flag.name}</span>
                        <span className="font-mono text-xs text-muted-foreground">
                          {flag.key}
                        </span>
                        {flag.description ? (
                          <span className="max-w-md text-xs text-muted-foreground">
                            {flag.description}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <StateBadge enabled={flag.enabled} degraded={degraded} />
                    </TableCell>
                    <TableCell>
                      <KindBadge kind={flag.kind} />
                    </TableCell>
                    <TableCell>
                      <VariantChips flag={flag} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default FeatureFlags;
