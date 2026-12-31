import { Choice } from "@/components/ui/check";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextField } from "@/components/ui/fields";
import { Pick, Segments } from "@/components/ui/pick";
import { useForm } from "@/components/ui/quick-form";
import { type Policy, type PolicyInput, type ProvidersPage, savePolicy, type Scope } from "@/data/ai-providers.functions";
import { useAct } from "@/lib/use-shell";

import { isBadNumber } from "./provider-form";
import { RESETS } from "./words";

type Props = { open: boolean; now: Policy | null; page: ProvidersPage; onClose: () => void };

const text = (value: number | null | undefined) => (value == null ? "" : String(value));
const amount = (typed: string) => (typed.trim() ? Number(typed) : null);
const toggled = (list: string[], one: string) =>
  list.includes(one) ? list.filter((other) => other !== one) : [...list, one];
/** A policy made elsewhere may start over after any number of days. */
const resets = (days: string) =>
  RESETS.some(({ value }) => value === days) ? RESETS : [...RESETS, { value: days, label: `Every ${days} days` }];

export function EditPolicy({ open, now, page, onClose }: Props) {
  const { providers, roles, agents } = page;
  const act = useAct();
  const { form, set, tried, setTried } = useForm(open, () => ({
    name: now?.name ?? "",
    about: now?.about ?? "",
    provider: now?.provider ?? providers[0]?.id ?? "",
    scope: now?.scope ?? ("all" as Scope),
    ids: now?.ids ?? [],
    models: now?.models ?? [],
    budgetEach: text(now?.budget.each),
    budgetTogether: text(now?.budget.together),
    budgetDays: String(now?.budget.days ?? 30),
    tokensEach: text(now?.tokens.each),
    tokensTogether: text(now?.tokens.together),
    tokenDays: String(now?.tokens.days ?? 1),
    personal: now?.personal ?? ("off" as Policy["personal"]),
    keepsPrompts: now?.keepsPrompts ?? false,
  }));
  const models = providers.find(({ id }) => id === form.provider)?.models ?? [];
  const audience = form.scope === "roles" ? roles : agents;

  const money = (typed: string) => tried && isBadNumber(typed) && "Use a number, or leave it empty.";
  const whole = (typed: string) =>
    tried && !Number.isInteger(Number(typed)) ? "Use a whole number, or leave it empty." : money(typed);
  const nobody = form.scope !== "all" && !form.ids.length;
  const amounts = [form.budgetEach, form.budgetTogether, form.tokensEach, form.tokensTogether];
  const blocked =
    !form.name.trim() ||
    nobody ||
    amounts.some(isBadNumber) ||
    ![form.tokensEach, form.tokensTogether].every((typed) => Number.isInteger(Number(typed)));

  const submit = async () => {
    setTried(true);
    if (blocked) return false;
    const input: PolicyInput = {
      name: form.name.trim(),
      about: form.about.trim(),
      provider: form.provider,
      scope: form.scope,
      ids: form.scope === "all" ? [] : form.ids,
      models: form.models.filter((model) => models.includes(model)),
      budget: { each: amount(form.budgetEach), together: amount(form.budgetTogether), days: Number(form.budgetDays) },
      tokens: { each: amount(form.tokensEach), together: amount(form.tokensTogether), days: Number(form.tokenDays) },
      personal: form.personal,
      keepsPrompts: form.keepsPrompts,
    };
    const saved = await act(() => savePolicy({ data: { id: now?.id ?? null, input } }), {
      done: now ? `${input.name} saved` : `${input.name} is on`,
    });
    return saved !== false;
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      wide
      title={now ? `Edit ${now.name}` : "Add policy"}
      note="For calls from code and agents. Threads follow only the provider's daily limit."
      submit={now ? "Save" : "Add policy"}
      onSubmit={submit}
    >
      <div className="pair">
        <TextField
          label="Name"
          autoFocus
          value={form.name}
          onChange={(name) => set({ name })}
          placeholder="Finance only"
          error={tried && !form.name.trim() && "Give it a name."}
        />
        <Field label="Provider">
          <Pick
            label="Provider"
            value={form.provider}
            onPick={(provider) => set({ provider, models: [] })}
            options={providers.map(({ id, name }) => ({ value: id, label: name }))}
          />
        </Field>
      </div>
      <Field label="Who it is for" error={tried && nobody && "Pick at least one."}>
        <Segments
          label="Who it is for"
          value={form.scope}
          onPick={(scope) => set({ scope, ids: [] })}
          options={[
            { value: "all", label: "Everyone" },
            { value: "roles", label: "Roles" },
            { value: "agents", label: "Agents" },
          ]}
        />
      </Field>
      {form.scope !== "all" &&
        (audience.length ? (
          <div>
            {/* On its own in the dialog, this list shrinks to nothing when the form gets long. */}
            <div className="ticks">
              {audience.map(({ id, name }) => (
                <Choice
                  key={id}
                  checked={form.ids.includes(id)}
                  onChange={() => set({ ids: toggled(form.ids, id) })}
                  label={name}
                />
              ))}
            </div>
          </div>
        ) : (
          <p className="dim">There are no agents yet.</p>
        ))}
      <div className="pair">
        <TextField
          label="Each may spend, in dollars"
          mono
          inputMode="decimal"
          value={form.budgetEach}
          onChange={(budgetEach) => set({ budgetEach })}
          placeholder="No limit"
          error={money(form.budgetEach)}
        />
        <TextField
          label="Together, in dollars"
          mono
          inputMode="decimal"
          value={form.budgetTogether}
          onChange={(budgetTogether) => set({ budgetTogether })}
          placeholder="No limit"
          error={money(form.budgetTogether)}
        />
      </div>
      <Field label="Starts over">
        <Pick
          label="Starts over"
          value={form.budgetDays}
          onPick={(budgetDays) => set({ budgetDays })}
          options={resets(form.budgetDays)}
        />
      </Field>
      <details className="fold" open={!!now?.models.length || undefined}>
        <summary>Which models</summary>
        <div>
          <Field label="Models they may use" hint="With none ticked, all of them are allowed.">
            <div className="ticks">
              {models.map((model) => (
                <Choice
                  key={model}
                  checked={form.models.includes(model)}
                  onChange={() => set({ models: toggled(form.models, model) })}
                  label={model}
                />
              ))}
            </div>
          </Field>
        </div>
      </details>
      <details className="fold" open={(!!now && (now.personal !== "off" || now.keepsPrompts)) || undefined}>
        <summary>Private details and prompts</summary>
        <div>
          <Field label="Private details in a prompt" hint="Like email addresses, phone numbers and card numbers.">
            <Pick
              label="Private details in a prompt"
              value={form.personal}
              onPick={(personal) => set({ personal })}
              options={[
                { value: "off", label: "Don't check" },
                { value: "redact", label: "Blank them out", hint: "The model gets the rest" },
                { value: "block", label: "Refuse the call" },
              ]}
            />
          </Field>
          <Choice
            as="switch"
            checked={form.keepsPrompts}
            onChange={(keepsPrompts) => set({ keepsPrompts })}
            label="Keep prompts for 30 days"
            hint="EnvSync stores what people wrote. Tell them first."
          />
        </div>
      </details>
      <details
        className="fold"
        open={now?.tokens.each != null || now?.tokens.together != null || !!whole(form.tokensEach) || !!whole(form.tokensTogether) || undefined}
      >
        <summary>Token limits and a note</summary>
        <div>
          <div className="pair">
            <TextField
              label="Tokens, each"
              mono
              inputMode="numeric"
              value={form.tokensEach}
              onChange={(tokensEach) => set({ tokensEach })}
              placeholder="No limit"
              error={whole(form.tokensEach)}
            />
            <TextField
              label="Tokens, together"
              mono
              inputMode="numeric"
              value={form.tokensTogether}
              onChange={(tokensTogether) => set({ tokensTogether })}
              placeholder="No limit"
              error={whole(form.tokensTogether)}
            />
          </div>
          <Field label="Tokens start over">
            <Pick
              label="Tokens start over"
              value={form.tokenDays}
              onPick={(tokenDays) => set({ tokenDays })}
              options={resets(form.tokenDays)}
            />
          </Field>
          <TextField label="Note" value={form.about} onChange={(about) => set({ about })} placeholder="What it is for" />
        </div>
      </details>
    </FormDialog>
  );
}
