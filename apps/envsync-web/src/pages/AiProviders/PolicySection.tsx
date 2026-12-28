import { useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";

import type { OrgAiGateway } from "@/api/byok-agent.api";
import { ConnectorLogo } from "@/components/ConnectorLogo";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { providerLogoUrl } from "@/pages/AiProviders/ai-providers-catalog";
import {
  accessLogStatusLabel,
  accessLogTime,
  accessLogTone,
  filterPolicies,
  policiesFromGateways,
  tokenTotal,
  POLICY_PERSISTENCE_NOTE,
  type DerivedPolicy,
} from "@/pages/AiProviders/ai-providers-policy";
import type { AiProvidersModel } from "@/pages/AiProviders/ai-providers-model";

type PolicySaveInput = {
  id: string;
  name: string;
  model: string;
  daily_spend_cap: string;
};

type PolicySectionProps = {
  model: AiProvidersModel;
  write: boolean;
  onSavePolicy?: (input: PolicySaveInput) => boolean | Promise<boolean | string | null> | string | null;
};

function toneClass(tone: ReturnType<typeof accessLogTone>) {
  if (tone === "denied") return "border-rose-500/30 bg-rose-500/10 text-rose-200";
  if (tone === "warning") return "border-amber-500/30 bg-amber-500/10 text-amber-100";
  return "border-border text-muted-foreground";
}

function AccessLogTable({ policy }: { policy: DerivedPolicy }) {
  if (policy.records.length === 0) {
    return (
      <p data-testid={`ai-providers-policy-log-empty-${policy.id}`} className="text-xs text-muted-foreground">
        No usage recorded yet.
      </p>
    );
  }
  return (
    <Table data-testid={`ai-providers-policy-log-${policy.id}`}>
      <TableHeader>
        <TableRow>
          <TableHead className="h-8 px-2 text-[11px]">Time</TableHead>
          <TableHead className="h-8 px-2 text-[11px]">User or agent</TableHead>
          <TableHead className="h-8 px-2 text-[11px]">Model</TableHead>
          <TableHead className="h-8 px-2 text-[11px]">Tokens</TableHead>
          <TableHead className="h-8 px-2 text-[11px]">Cost</TableHead>
          <TableHead className="h-8 px-2 text-[11px]">Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {policy.records.slice(0, 8).map((record) => {
          const tone = accessLogTone(record);
          return (
            <TableRow
              key={record.id}
              data-testid={`ai-providers-policy-log-row-${record.id}`}
              data-tone={tone}
              className={cn("text-xs", toneClass(tone))}
            >
              <TableCell className="px-2 py-1.5">{accessLogTime(record.created_at)}</TableCell>
              <TableCell className="px-2 py-1.5">{record.identity_label || record.identity_type || "—"}</TableCell>
              <TableCell className="px-2 py-1.5">{record.model || "—"}</TableCell>
              <TableCell className="px-2 py-1.5">{tokenTotal(record)}</TableCell>
              <TableCell className="px-2 py-1.5">{record.estimated_cost}</TableCell>
              <TableCell className="px-2 py-1.5">{accessLogStatusLabel(record)}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

function PolicyCard({ policy }: { policy: DerivedPolicy }) {
  return (
    <article
      data-testid={`ai-providers-policy-${policy.id}`}
      className="space-y-3 rounded-md border border-border px-3 py-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm text-foreground">{policy.name}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" className="font-normal">
              {policy.sourceLabel}
            </Badge>
            <span className="text-xs text-muted-foreground">→</span>
            <Badge variant="outline" className="gap-1 font-normal">
              <ConnectorLogo name={policy.providerLabel} logoUrl={providerLogoUrl(policy.provider)} size="sm" />
              {policy.providerLabel}
            </Badge>
          </div>
        </div>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Active
          <Switch
            checked
            disabled
            onCheckedChange={() => undefined}
            aria-label="Connected routes stay active until deleted"
          />
        </label>
      </div>

      <div>
        <h3 className="mb-1 text-xs font-medium text-foreground">Limits</h3>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="h-8 px-2 text-[11px]" />
              <TableHead className="h-8 px-2 text-[11px]">Group</TableHead>
              <TableHead className="h-8 px-2 text-[11px]">Individual</TableHead>
              <TableHead className="h-8 px-2 text-[11px]">Resets every</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell className="px-2 py-1.5 text-xs text-foreground">Budget limit</TableCell>
              <TableCell className="px-2 py-1.5 text-xs">{policy.budgetLabel}</TableCell>
              <TableCell className="px-2 py-1.5 text-xs text-muted-foreground">—</TableCell>
              <TableCell className="px-2 py-1.5 text-xs">{policy.budgetReset}</TableCell>
            </TableRow>
            <TableRow>
              <TableCell className="px-2 py-1.5 text-xs text-foreground">Token limit</TableCell>
              <TableCell className="px-2 py-1.5 text-xs text-muted-foreground">Not available</TableCell>
              <TableCell className="px-2 py-1.5 text-xs text-muted-foreground">—</TableCell>
              <TableCell className="px-2 py-1.5 text-xs text-muted-foreground">—</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>

      <div>
        <h3 className="mb-1 text-xs font-medium text-foreground">Guardrails</h3>
        <div className="flex flex-wrap gap-1.5">
          {policy.models.length > 0 ? (
            policy.models.map((model) => (
              <Badge key={model} variant="outline" className="font-normal">
                {model}
              </Badge>
            ))
          ) : (
            <span className="text-xs text-muted-foreground">No model allowlist</span>
          )}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Prompt capture: not stored</p>
        <p className="text-xs text-muted-foreground">PII redaction: not stored</p>
      </div>

      <div>
        <h3 className="mb-1 text-xs font-medium text-foreground">Live access log</h3>
        <AccessLogTable policy={policy} />
      </div>
    </article>
  );
}

export function PolicySection({ model, write, onSavePolicy }: PolicySectionProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("policy");
  const [draft, setDraft] = useState({
    id: "",
    name: "",
    description: "",
    source: "organization",
    model: "",
    daily_spend_cap: "",
  });
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const policies = useMemo(
    () => filterPolicies(policiesFromGateways(model.gateways, model.records), query),
    [model.gateways, model.records, query],
  );

  const openCreate = (gateway?: OrgAiGateway) => {
    const selected = gateway ?? model.gateways[0];
    setDraft({
      id: selected?.id ?? "",
      name: selected?.name ?? "",
      description: "",
      source: "organization",
      model: selected?.allowed_models.join(", ") ?? "",
      daily_spend_cap: selected?.daily_spend_cap ?? "",
    });
    setSaveError(null);
    setTab("policy");
    setOpen(true);
  };

  const canSave = Boolean(draft.id) && write;

  return (
    <section data-testid="ai-providers-policies" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-medium text-foreground">Route policies</h2>
          <p className="text-xs text-muted-foreground">
            Derived from connected providers. Token limits and capture settings are not stored yet.
          </p>
        </div>
        {write ? (
          <button
            type="button"
            data-testid="ai-providers-add-policy"
            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-foreground"
            onClick={() => openCreate()}
          >
            <Plus className="size-3.5" />
            Add Policy
          </button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[12rem] flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            data-testid="ai-providers-policy-search"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Search by name or description…"
            className="w-full rounded-md border border-border bg-background py-1.5 pl-7 pr-2 text-sm text-foreground"
          />
        </label>
        <span className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground">Filters</span>
      </div>

      {model.gateways.length === 0 && model.state !== "loading" ? (
        <div
          data-testid="ai-providers-policy-empty"
          className="flex flex-col items-start gap-2 rounded-md border border-dashed border-border px-4 py-8"
        >
          <p className="text-sm text-foreground">Create your first policy</p>
          <p className="text-xs text-muted-foreground">
            Connect a provider to derive a route policy from its models and daily spend cap.
          </p>
          {write ? (
            <button
              type="button"
              className="rounded-md bg-foreground px-3 py-1.5 text-sm text-background"
              onClick={() => openCreate()}
            >
              Add Policy
            </button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3">
          {policies.map((policy) => (
            <PolicyCard key={policy.id} policy={policy} />
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Edit route policy</DialogTitle>
            <DialogDescription>{POLICY_PERSISTENCE_NOTE}</DialogDescription>
          </DialogHeader>
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="policy">Policy</TabsTrigger>
              <TabsTrigger value="limits">Limits</TabsTrigger>
              <TabsTrigger value="guardrails">Guardrails</TabsTrigger>
            </TabsList>
            <TabsContent value="policy" className="space-y-3">
              <label className="block text-xs text-muted-foreground">
                Gateway name
                <input
                  value={draft.name}
                  onChange={(event) => {
                    const { value } = event.currentTarget;
                    setDraft((prev) => ({ ...prev, name: value }));
                  }}
                  className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                />
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  This is the x-envsync-gateway value callers send.
                </span>
              </label>
              <label className="block text-xs text-muted-foreground">
                Description
                <textarea
                  value={draft.description}
                  onChange={(event) => {
                    const { value } = event.currentTarget;
                    setDraft((prev) => ({ ...prev, description: value }));
                  }}
                  placeholder="Not stored yet"
                  className="mt-1 min-h-[4rem] w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs text-muted-foreground">
                  Source
                  <select
                    value={draft.source}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      setDraft((prev) => ({ ...prev, source: value }));
                    }}
                    className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                  >
                    <option value="organization">Organization</option>
                    {model.live.roleCount != null ? (
                      <option value="roles">Org roles ({model.live.roleCount})</option>
                    ) : (
                      <option value="roles">Org roles</option>
                    )}
                    {model.live.agentCount != null ? (
                      <option value="agents">MCP Agents ({model.live.agentCount})</option>
                    ) : (
                      <option value="agents">MCP Agents</option>
                    )}
                  </select>
                </label>
                <label className="block text-xs text-muted-foreground">
                  Provider
                  <select
                    value={draft.id}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      const gateway = model.gateways.find((row) => row.id === value);
                      setDraft((prev) => ({
                        ...prev,
                        id: value,
                        name: gateway?.name ?? prev.name,
                        model: gateway?.allowed_models.join(", ") ?? prev.model,
                        daily_spend_cap: gateway?.daily_spend_cap ?? "",
                      }));
                    }}
                    className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                  >
                    <option value="">Select a connected provider</option>
                    {model.gateways.map((gateway) => (
                      <option key={gateway.id} value={gateway.id}>
                        {gateway.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </TabsContent>
            <TabsContent value="limits" className="space-y-3">
              <label className="block text-xs text-muted-foreground">
                Daily spend cap
                <input
                  value={draft.daily_spend_cap}
                  onChange={(event) => {
                    const { value } = event.currentTarget;
                    setDraft((prev) => ({ ...prev, daily_spend_cap: value }));
                  }}
                  className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                />
              </label>
              <label className="block text-xs text-muted-foreground">
                Token limit
                <input
                  disabled
                  placeholder="Not available yet"
                  className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                />
              </label>
            </TabsContent>
            <TabsContent value="guardrails" className="space-y-3">
              <label className="block text-xs text-muted-foreground">
                Model allowlist
                <input
                  value={draft.model}
                  onChange={(event) => {
                    const { value } = event.currentTarget;
                    setDraft((prev) => ({ ...prev, model: value }));
                  }}
                  className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                />
              </label>
              <p className="text-xs text-muted-foreground">Prompt capture is not stored on EnvSync.</p>
              <p className="text-xs text-muted-foreground">PII redaction is not stored yet.</p>
            </TabsContent>
          </Tabs>
          {saveError ? (
            <p className="text-xs text-destructive" data-testid="ai-providers-policy-error">
              {saveError}
            </p>
          ) : null}
          <DialogFooter>
            <button
              type="button"
              data-testid="ai-providers-policy-save"
              disabled={!canSave || saving}
              title={canSave ? POLICY_PERSISTENCE_NOTE : "Connect a provider first. Policies are derived from connected providers."}
              className="rounded-md bg-foreground px-3 py-1.5 text-sm text-background disabled:opacity-50"
              onClick={() => {
                if (!canSave || saving) return;
                setSaving(true);
                setSaveError(null);
                void Promise.resolve(onSavePolicy?.({
                  id: draft.id,
                  name: draft.name,
                  model: draft.model,
                  daily_spend_cap: draft.daily_spend_cap,
                })).then((result) => {
                  if (result === false) {
                    setSaveError("Could not save this route policy.");
                    return;
                  }
                  if (typeof result === "string" && result) {
                    setSaveError(result);
                    return;
                  }
                  setOpen(false);
                }).finally(() => {
                  setSaving(false);
                });
              }}
            >
              Save
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
