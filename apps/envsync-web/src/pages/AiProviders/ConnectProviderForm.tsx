import type { FormEvent } from "react";

import { ConnectorLogo } from "@/components/ConnectorLogo";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  catalogGroups,
  catalogHint,
  visibleCatalog,
} from "@/pages/AiProviders/ai-providers-catalog";
import { SecretField } from "@/pages/AiProviders/SecretField";
import type { AiProviderForm, AiProvidersModel } from "@/pages/AiProviders/ai-providers-model";

const inputClass =
  "mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground";
const labelClass = "block text-xs text-muted-foreground";

type ConnectProviderFormProps = {
  model: AiProvidersModel;
  onForm?: (field: keyof AiProviderForm, value: string | boolean) => void;
  onSelectProvider?: (provider: string) => void;
  onCreate?: (event: FormEvent<HTMLFormElement>) => void;
};

export function ConnectProviderForm({
  model,
  onForm,
  onSelectProvider,
  onCreate,
}: ConnectProviderFormProps) {
  const catalog = visibleCatalog(model.providers);
  const groups = catalogGroups(catalog);
  const selected = catalog.find((entry) => entry.id === model.form.provider);

  return (
    <form
      data-testid="ai-providers-connect-sheet"
      className="space-y-3 rounded-xl border border-border bg-card p-4"
      onSubmit={(event) => {
        event.preventDefault();
        onCreate?.(event);
      }}
    >
      <h2 className="text-sm font-medium text-foreground">Connect a provider</h2>
      {model.gateways.length > 0 ? (
        <p data-testid="ai-providers-second-gateway-warning" className="text-sm text-muted-foreground">
          Unnamed chat completions use the organization default gateway. Send x-envsync-gateway to target a specific provider.
        </p>
      ) : null}
      {model.formError && !model.edit ? (
        <p data-testid="ai-providers-form-error" className="text-sm text-muted-foreground">
          {model.formError}
        </p>
      ) : null}

      <input type="hidden" name="provider" value={model.form.provider} />

      <Tabs defaultValue="provider">
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="provider">Provider</TabsTrigger>
          <TabsTrigger value="models">Models & Limits</TabsTrigger>
        </TabsList>

        <TabsContent value="provider" forceMount className="space-y-3 data-[state=inactive]:hidden">
          <div data-testid="ai-providers-catalog" className="space-y-3">
            {groups.map((group) => (
              <fieldset key={group.id} className="space-y-2">
                <legend className="text-xs text-muted-foreground">{group.label}</legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {group.entries.map((entry) => {
                    const pressed = model.form.provider === entry.id;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        data-testid={`ai-providers-catalog-${entry.id}`}
                        aria-pressed={pressed}
                        className={cn(
                          "flex items-center gap-2 rounded-md border px-2 py-1.5 text-left text-xs text-foreground",
                          pressed ? "border-foreground bg-muted" : "border-border bg-background",
                        )}
                        onClick={() => onSelectProvider?.(entry.id)}
                      >
                        <ConnectorLogo name={entry.label} logoUrl={entry.logoUrl} size="sm" />
                        <span className="min-w-0 truncate">{entry.label}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </div>

          <div data-testid="ai-providers-connect-grid" className="grid gap-3 sm:grid-cols-2">
            <label className={labelClass}>
              Name
              <input
                name="name"
                value={model.form.name}
                onChange={(event) => onForm?.("name", event.currentTarget.value)}
                className={inputClass}
              />
            </label>
            <div className={labelClass}>
              Provider
              <p className="mt-1 flex h-[34px] items-center gap-2 rounded-md border border-border bg-background px-2 text-sm text-foreground">
                <ConnectorLogo
                  name={selected?.label ?? model.form.provider}
                  logoUrl={selected?.logoUrl}
                  size="sm"
                />
                <span className="truncate">{selected?.label ?? model.form.provider}</span>
              </p>
            </div>
            <label className={labelClass}>
              Model
              <input
                name="model"
                value={model.form.model}
                onChange={(event) => onForm?.("model", event.currentTarget.value)}
                className={inputClass}
              />
            </label>
            <label className={labelClass}>
              Upstream URL
              <input
                data-testid="ai-providers-base-url"
                name="base_url"
                value={model.form.base_url}
                placeholder={selected?.placeholderBaseUrl}
                onChange={(event) => onForm?.("base_url", event.currentTarget.value)}
                className={inputClass}
              />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">{catalogHint(model.form.provider)}</p>
          <SecretField
            label="Provider key"
            name="provider_key"
            value={model.form.provider_key}
            testId="ai-providers-connect-key"
            onChange={(value) => onForm?.("provider_key", value)}
          />
        </TabsContent>

        <TabsContent value="models" forceMount className="space-y-3 data-[state=inactive]:hidden">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelClass}>
              Daily spend cap
              <input
                name="daily_spend_cap"
                value={model.form.daily_spend_cap}
                onChange={(event) => onForm?.("daily_spend_cap", event.currentTarget.value)}
                className={inputClass}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className={labelClass}>
                Input / 1M tokens
                <input
                  data-testid="ai-providers-input-price"
                  name="input_per_million"
                  value={model.form.input_per_million}
                  onChange={(event) => onForm?.("input_per_million", event.currentTarget.value)}
                  className={inputClass}
                />
              </label>
              <label className={labelClass}>
                Output / 1M tokens
                <input
                  data-testid="ai-providers-output-price"
                  name="output_per_million"
                  value={model.form.output_per_million}
                  onChange={(event) => onForm?.("output_per_million", event.currentTarget.value)}
                  className={inputClass}
                />
              </label>
            </div>
            <label className={labelClass}>
              Auth group
              <select
                data-testid="ai-providers-auth-group"
                name="auth_group"
                value={model.form.auth_group}
                onChange={(event) => onForm?.("auth_group", event.currentTarget.value)}
                className={inputClass}
              >
                <option value="">Any role</option>
                {(model.live.roles ?? []).map((role) => (
                  <option key={role.id} value={role.name}>{role.name}</option>
                ))}
              </select>
            </label>
            <label className={labelClass}>
              Project scope
              <select
                data-testid="ai-providers-app-id"
                name="app_id"
                value={model.form.app_id}
                onChange={(event) => onForm?.("app_id", event.currentTarget.value)}
                className={inputClass}
              >
                <option value="">Organization</option>
                {model.projects.map((project) => (
                  <option key={project.id} value={project.id}>{project.name}</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                data-testid="ai-providers-step-up"
                type="checkbox"
                name="step_up_required"
                checked={model.form.step_up_required}
                onChange={(event) => onForm?.("step_up_required", event.currentTarget.checked)}
              />
              Require step-up verification
            </label>
          </div>
        </TabsContent>
      </Tabs>

      <button
        type="submit"
        data-testid="ai-providers-connect"
        className="rounded-md bg-foreground px-3 py-1.5 text-sm text-background"
      >
        Connect
      </button>
    </form>
  );
}
