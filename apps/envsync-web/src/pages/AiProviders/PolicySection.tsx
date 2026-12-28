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
  draftFromPolicy,
  emptyPolicyDraft,
  filterPolicies,
  policyWriteFromDraft,
  RESET_DAY_OPTIONS,
  routePoliciesFromApi,
  tokenTotal,
  type PolicyDraft,
  type RoutePolicy,
} from "@/pages/AiProviders/ai-providers-policy";
import type { AiProvidersModel } from "@/pages/AiProviders/ai-providers-model";

type PolicySectionProps = {
  model: AiProvidersModel;
  write: boolean;
  onSavePolicy?: (input: { id: string | null; body: Extract<ReturnType<typeof policyWriteFromDraft>, { ok: true }>["body"] }) => boolean | Promise<boolean | string | null> | string | null;
  onTogglePolicy?: (id: string, enabled: boolean) => void;
  onDeletePolicy?: (id: string) => void;
};

function toneClass(tone: ReturnType<typeof accessLogTone>) {
  if (tone === "denied") return "border-rose-500/30 bg-rose-500/10 text-rose-200";
  if (tone === "warning") return "border-amber-500/30 bg-amber-500/10 text-amber-100";
  return "border-border text-muted-foreground";
}

function AccessLogTable({ policy }: { policy: RoutePolicy }) {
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

function PolicyCard({
  policy,
  write,
  onEdit,
  onToggle,
  onDelete,
}: {
  policy: RoutePolicy;
  write: boolean;
  onEdit?: (policy: RoutePolicy) => void;
  onToggle?: (id: string, enabled: boolean) => void;
  onDelete?: (id: string) => void;
}) {
  return (
    <article
      data-testid={`ai-providers-policy-${policy.id}`}
      className="space-y-3 rounded-md border border-border px-3 py-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm text-foreground">{policy.name}</p>
          {policy.description ? (
            <p className="mt-0.5 text-xs text-muted-foreground">{policy.description}</p>
          ) : null}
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
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Active
            <Switch
              checked={policy.enabled}
              disabled={!write}
              onCheckedChange={(checked) => onToggle?.(policy.id, checked)}
              aria-label={policy.enabled ? "Disable policy" : "Enable policy"}
              data-testid={`ai-providers-policy-toggle-${policy.id}`}
            />
          </label>
          {write ? (
            <>
              <button
                type="button"
                data-testid={`ai-providers-policy-edit-${policy.id}`}
                className="rounded-md border border-border px-2 py-1 text-xs text-foreground"
                onClick={() => onEdit?.(policy)}
              >
                Edit
              </button>
              <button
                type="button"
                data-testid={`ai-providers-policy-delete-${policy.id}`}
                className="rounded-md border border-border px-2 py-1 text-xs text-foreground"
                onClick={() => onDelete?.(policy.id)}
              >
                Delete
              </button>
            </>
          ) : null}
        </div>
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
              <TableCell className="px-2 py-1.5 text-xs">{policy.budgetGroupLabel}</TableCell>
              <TableCell className="px-2 py-1.5 text-xs">{policy.budgetIndividualLabel}</TableCell>
              <TableCell className="px-2 py-1.5 text-xs">{policy.budgetReset}</TableCell>
            </TableRow>
            <TableRow>
              <TableCell className="px-2 py-1.5 text-xs text-foreground">Token limit</TableCell>
              <TableCell className="px-2 py-1.5 text-xs">{policy.tokenGroupLabel}</TableCell>
              <TableCell className="px-2 py-1.5 text-xs">{policy.tokenIndividualLabel}</TableCell>
              <TableCell className="px-2 py-1.5 text-xs">{policy.tokenReset}</TableCell>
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
            <span className="text-xs text-muted-foreground">No extra model allowlist</span>
          )}
          <Badge variant="outline" className="font-normal" data-testid={`ai-providers-policy-pii-${policy.id}`}>
            {policy.piiRedactionEnabled
              ? `PII ${policy.piiRedactionMode === "block" ? "block" : "redact"}`
              : "PII off"}
          </Badge>
          <Badge variant="outline" className="font-normal" data-testid={`ai-providers-policy-capture-${policy.id}`}>
            {policy.promptCaptureEnabled
              ? `Prompt capture ${policy.promptCaptureRetentionDays}d`
              : "Prompt capture off"}
          </Badge>
        </div>
      </div>

      <div>
        <h3 className="mb-1 text-xs font-medium text-foreground">Live access log</h3>
        <AccessLogTable policy={policy} />
      </div>
    </article>
  );
}

function SourcePicker({
  draft,
  model,
  onChange,
}: {
  draft: PolicyDraft;
  model: AiProvidersModel;
  onChange: (ids: string[]) => void;
}) {
  const options = draft.sourceScope === "roles" ? (model.live.roles ?? []) : (model.live.agents ?? []);
  if (draft.sourceScope === "all") return null;
  if (options.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        {draft.sourceScope === "roles" ? "No roles loaded." : "No agents loaded."}
      </p>
    );
  }
  return (
    <fieldset className="space-y-1 rounded-md border border-border px-2 py-2">
      <legend className="text-xs text-muted-foreground">
        {draft.sourceScope === "roles" ? "Roles" : "Agents"}
      </legend>
      {options.map((option) => {
        const checked = draft.sourceIds.includes(option.id);
        return (
          <label key={option.id} className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={checked}
              onChange={() => {
                onChange(
                  checked
                    ? draft.sourceIds.filter((id) => id !== option.id)
                    : [...draft.sourceIds, option.id],
                );
              }}
            />
            {option.name}
          </label>
        );
      })}
    </fieldset>
  );
}

export function PolicySection({ model, write, onSavePolicy, onTogglePolicy, onDeletePolicy }: PolicySectionProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("policy");
  const [draft, setDraft] = useState<PolicyDraft>(emptyPolicyDraft(model.gateways[0]));
  const [draftError, setDraftError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const policies = useMemo(
    () => filterPolicies(
      routePoliciesFromApi({
        policies: model.policies,
        gateways: model.gateways,
        records: model.records,
        roles: model.live.roles ?? [],
        agents: model.live.agents ?? [],
      }),
      query,
    ),
    [model.policies, model.gateways, model.records, model.live.roles, model.live.agents, query],
  );

  const openCreate = (gateway?: OrgAiGateway) => {
    setDraft(emptyPolicyDraft(gateway ?? model.gateways[0]));
    setDraftError(null);
    setSaving(false);
    setTab("policy");
    setOpen(true);
  };

  const openEdit = (policy: RoutePolicy) => {
    const stored = model.policies.find((row) => row.id === policy.id);
    const gateway = model.gateways.find((row) => row.id === policy.gatewayId);
    setDraft(stored ? draftFromPolicy(stored, gateway) : emptyPolicyDraft(gateway));
    setDraftError(null);
    setTab("policy");
    setOpen(true);
  };

  const canSave = Boolean(draft.gatewayId) && write;

  return (
    <section data-testid="ai-providers-policies" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-medium text-foreground">Route policies</h2>
          <p className="text-xs text-muted-foreground">
            Token limits, budget limits, PII redaction, and prompt capture for the model proxy.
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

      {policies.length === 0 ? (
        <div
          data-testid="ai-providers-policy-empty"
          className="flex flex-col items-start gap-2 rounded-md border border-dashed border-border px-4 py-8"
        >
          <p className="text-sm text-foreground">Create your first policy</p>
          <p className="text-xs text-muted-foreground">
            {model.gateways.length === 0
              ? "Connect a provider, then add a route policy for limits and guardrails."
              : "Add a route policy to set token limits, budget limits, and guardrails."}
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
            <PolicyCard
              key={policy.id}
              policy={policy}
              write={write}
              onEdit={openEdit}
              onToggle={onTogglePolicy}
              onDelete={onDeletePolicy}
            />
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{draft.id ? "Edit policy" : "Create policy"}</DialogTitle>
            <DialogDescription>
              Source, provider, limits, and guardrails save to this organization.
            </DialogDescription>
          </DialogHeader>
          {draftError ? (
            <p data-testid="ai-providers-policy-form-error" className="text-sm text-muted-foreground">
              {draftError}
            </p>
          ) : null}
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="policy">Policy</TabsTrigger>
              <TabsTrigger value="limits">Limits</TabsTrigger>
              <TabsTrigger value="guardrails">Guardrails</TabsTrigger>
            </TabsList>
            <TabsContent value="policy" className="space-y-3">
              <label className="block text-xs text-muted-foreground">
                Policy name
                <input
                  value={draft.name}
                  onChange={(event) => {
                    const { value } = event.currentTarget;
                    setDraft((prev) => ({ ...prev, name: value }));
                  }}
                  className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                />
              </label>
              <label className="block text-xs text-muted-foreground">
                Description
                <textarea
                  value={draft.description}
                  onChange={(event) => {
                    const { value } = event.currentTarget;
                    setDraft((prev) => ({ ...prev, description: value }));
                  }}
                  placeholder="Optional"
                  className="mt-1 min-h-[4rem] w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                Enabled
                <Switch
                  checked={draft.enabled}
                  onCheckedChange={(checked) => setDraft((prev) => ({ ...prev, enabled: checked }))}
                  aria-label="Enable policy"
                />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs text-muted-foreground">
                  Source
                  <select
                    value={draft.sourceScope}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      const sourceScope = value as PolicyDraft["sourceScope"];
                      setDraft((prev) => ({ ...prev, sourceScope, sourceIds: [] }));
                    }}
                    className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                  >
                    <option value="all">All</option>
                    <option value="roles">
                      {model.live.roleCount != null ? `Roles (${model.live.roleCount})` : "Roles"}
                    </option>
                    <option value="agents">
                      {model.live.agentCount != null ? `Agents (${model.live.agentCount})` : "Agents"}
                    </option>
                  </select>
                </label>
                <label className="block text-xs text-muted-foreground">
                  Provider
                  <select
                    value={draft.gatewayId}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      const gateway = model.gateways.find((row) => row.id === value);
                      setDraft((prev) => ({
                        ...prev,
                        gatewayId: value,
                        models: prev.models || gateway?.allowed_models.join(", ") || "",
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
              <SourcePicker
                draft={draft}
                model={model}
                onChange={(sourceIds) => setDraft((prev) => ({ ...prev, sourceIds }))}
              />
            </TabsContent>
            <TabsContent value="limits" className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs text-muted-foreground">
                  Group budget limit
                  <input
                    value={draft.groupBudget}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      setDraft((prev) => ({ ...prev, groupBudget: value }));
                    }}
                    placeholder="Unlimited"
                    className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                  />
                </label>
                <label className="block text-xs text-muted-foreground">
                  Individual budget limit
                  <input
                    value={draft.individualBudget}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      setDraft((prev) => ({ ...prev, individualBudget: value }));
                    }}
                    placeholder="Unlimited"
                    className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                  />
                </label>
                <label className="block text-xs text-muted-foreground">
                  Budget resets every
                  <select
                    value={String(draft.budgetResetDays)}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      setDraft((prev) => ({ ...prev, budgetResetDays: Number(value) }));
                    }}
                    className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                  >
                    {RESET_DAY_OPTIONS.map((days) => (
                      <option key={days} value={days}>{days}d</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs text-muted-foreground">
                  Group token limit
                  <input
                    value={draft.groupTokens}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      setDraft((prev) => ({ ...prev, groupTokens: value }));
                    }}
                    placeholder="Unlimited"
                    className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                  />
                </label>
                <label className="block text-xs text-muted-foreground">
                  Individual token limit
                  <input
                    value={draft.individualTokens}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      setDraft((prev) => ({ ...prev, individualTokens: value }));
                    }}
                    placeholder="Unlimited"
                    className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                  />
                </label>
                <label className="block text-xs text-muted-foreground">
                  Token resets every
                  <select
                    value={String(draft.tokenResetDays)}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      setDraft((prev) => ({ ...prev, tokenResetDays: Number(value) }));
                    }}
                    className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                  >
                    {RESET_DAY_OPTIONS.map((days) => (
                      <option key={days} value={days}>{days}d</option>
                    ))}
                  </select>
                </label>
              </div>
            </TabsContent>
            <TabsContent value="guardrails" className="space-y-3">
              <label className="block text-xs text-muted-foreground">
                Model allowlist
                <input
                  value={draft.models}
                  onChange={(event) => {
                    const { value } = event.currentTarget;
                    setDraft((prev) => ({ ...prev, models: value }));
                  }}
                  placeholder="Comma-separated models"
                  className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                PII redaction
                <Switch
                  checked={draft.piiRedactionEnabled}
                  onCheckedChange={(checked) => setDraft((prev) => ({ ...prev, piiRedactionEnabled: checked }))}
                  aria-label="Enable PII redaction"
                />
              </label>
              {draft.piiRedactionEnabled ? (
                <label className="block text-xs text-muted-foreground">
                  PII mode
                  <select
                    value={draft.piiRedactionMode}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      setDraft((prev) => ({
                        ...prev,
                        piiRedactionMode: value as PolicyDraft["piiRedactionMode"],
                      }));
                    }}
                    className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                  >
                    <option value="redact">Redact</option>
                    <option value="block">Block</option>
                  </select>
                </label>
              ) : null}
              <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                Prompt capture
                <Switch
                  checked={draft.promptCaptureEnabled}
                  onCheckedChange={(checked) => setDraft((prev) => ({ ...prev, promptCaptureEnabled: checked }))}
                  aria-label="Enable prompt capture"
                />
              </label>
              {draft.promptCaptureEnabled ? (
                <label className="block text-xs text-muted-foreground">
                  Capture retention
                  <select
                    value={String(draft.promptCaptureRetentionDays)}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      setDraft((prev) => ({
                        ...prev,
                        promptCaptureRetentionDays: Number(value),
                      }));
                    }}
                    className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
                  >
                    {RESET_DAY_OPTIONS.map((days) => (
                      <option key={days} value={days}>{days}d</option>
                    ))}
                  </select>
                </label>
              ) : null}
            </TabsContent>
          </Tabs>
          <DialogFooter>
            <button
              type="button"
              data-testid="ai-providers-policy-save"
              disabled={!canSave || saving}
              title={canSave ? "Save this policy" : "Connect a provider first."}
              className="rounded-md bg-foreground px-3 py-1.5 text-sm text-background disabled:opacity-50"
              onClick={() => {
                if (!canSave || saving) return;
                const result = policyWriteFromDraft(draft);
                if (result.ok === false) {
                  setDraftError(result.error);
                  return;
                }
                setSaving(true);
                setDraftError(null);
                void Promise.resolve(onSavePolicy?.({ id: draft.id, body: result.body })).then((outcome) => {
                  if (outcome === false) {
                    setDraftError("The policy could not be saved.");
                    return;
                  }
                  if (typeof outcome === "string" && outcome) {
                    setDraftError(outcome);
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
