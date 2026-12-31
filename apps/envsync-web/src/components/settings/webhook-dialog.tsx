import { PlanNote } from "@/components/plan-note";
import { Choice } from "@/components/ui/check";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextField } from "@/components/ui/fields";
import { Pick } from "@/components/ui/pick";
import { useForm } from "@/components/ui/quick-form";
import { saveWebhook, type Webhook } from "@/data/webhooks.functions";
import { useAct, usePlanLimit, useShell } from "@/lib/use-shell";
import { addressProblem, NEW_WEBHOOK_KINDS, WEBHOOK_EVENTS, WEBHOOK_KINDS } from "@/lib/webhooks";

import { useKept } from "./use-kept";

export type EditedWebhook = Webhook & { address: string };

type WebhookDialogProps = {
  open: boolean;
  /** The one being changed, or null for a new one. */
  editing: EditedWebhook | null;
  onClose: () => void;
};

export function WebhookDialog({ open, editing, onClose }: WebhookDialogProps) {
  const { projects } = useShell();
  const act = useAct();
  const { full } = usePlanLimit("webhooks");
  const hook = useKept(open, editing);
  const { form, set, tried, setTried } = useForm(open, () => ({
    name: editing?.name ?? "",
    address: editing?.address ?? "",
    kind: editing?.kind ?? ("CUSTOM" as const),
    project: editing?.projectId ?? "org",
    events: editing?.events ?? ["secret_updated", "env_updated"],
    active: editing?.active ?? true,
  }));
  const name = form.name.trim();
  const problem = addressProblem(form.address);
  const kinds = hook && !NEW_WEBHOOK_KINDS.includes(hook.kind) ? [...NEW_WEBHOOK_KINDS, hook.kind] : NEW_WEBHOOK_KINDS;

  const save = async () => {
    setTried(true);
    if (!name || problem || !form.events.length) return false;
    const { kind, active, events, project } = form;
    const sameEvents = hook?.events.length === events.length && events.every((one) => hook.events.includes(one));
    const data = {
      id: hook?.id,
      name,
      kind,
      active,
      events: sameEvents ? undefined : events,
      address: form.address.trim(),
      projectId: project === "org" ? null : project,
    };
    return (await act(() => saveWebhook({ data }), { done: `${name} ${hook ? "saved" : "created"}` })) !== false;
  };
  const toggle = (event: string, on: boolean) =>
    set({ events: on ? [...form.events, event] : form.events.filter((one) => one !== event) });

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={hook ? `Edit ${hook.name}` : "New webhook"}
      submit={hook ? "Save" : "Create webhook"}
      blocked={!hook && full}
      onSubmit={save}
    >
      {/* The API keeps the first name a webhook gets. */}
      {!hook && (
        <>
          <PlanNote of="webhooks" />
          <TextField
            label="Name"
            autoFocus
            value={form.name}
            placeholder="Restart checkout"
            onChange={(value) => set({ name: value })}
            error={tried && !name && "Give it a name."}
          />
        </>
      )}
      <div className="pair">
        <Field label="Sends to">
          <Pick
            label="Sends to"
            value={form.kind}
            onPick={(kind) => set({ kind })}
            options={kinds.map((kind) => ({ value: kind, label: WEBHOOK_KINDS[kind] }))}
          />
        </Field>
        <Field label="About">
          <Pick
            label="About"
            value={form.project}
            onPick={(project) => set({ project })}
            options={[
              { value: "org", label: "Whole organization" },
              ...projects.map((project) => ({ value: project.id, label: project.name })),
            ]}
          />
        </Field>
      </div>
      <TextField
        label="Address"
        type="url"
        inputMode="url"
        className="hdx-mask"
        value={form.address}
        placeholder="https://"
        onChange={(address) => set({ address })}
        error={tried && problem}
      />
      <Field
        label="Events"
        aside={`${form.events.length} picked`}
        error={tried && !form.events.length && "Pick at least one event."}
      >
        <div className="events">
          {WEBHOOK_EVENTS.map(({ group, items }) => (
            <div key={group}>
              <small>{group}</small>
              {items.map(([event, label]) => (
                <Choice
                  key={event}
                  checked={form.events.includes(event)}
                  onChange={(on) => toggle(event, on)}
                  label={label}
                />
              ))}
            </div>
          ))}
        </div>
      </Field>
      <Choice
        as="switch"
        checked={form.active}
        onChange={(active) => set({ active })}
        label="On"
        hint="Turn it off to keep the settings and stop sending"
      />
    </FormDialog>
  );
}
