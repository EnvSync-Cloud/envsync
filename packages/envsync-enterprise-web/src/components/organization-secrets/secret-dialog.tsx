import { useState } from "react";

import { type FormField, QuickForm, required } from "@shell/components/ui/quick-form";
import { Note } from "@shell/components/ui/states";
import type { Colleague } from "@shell/data/projects.functions";
import { useAct } from "@shell/lib/use-shell";

import { addSecret, type Newer, type OrganizationSecret, saveSecret } from "../../data/organization-secrets.functions";
import { Changes } from "../keys/changes";

type SecretDialogProps = {
  open: boolean;
  onClose: () => void;
  secrets: OrganizationSecret[];
  people: Colleague[];
  editing: OrganizationSecret | null;
};

type Form = { name: string; note: string; value: string };

export function SecretDialog({ open, onClose, secrets, people, editing }: SecretDialogProps) {
  const act = useAct();
  const [newer, setNewer] = useState<Newer | null>(null);
  const current = newer ?? editing;

  const close = () => {
    setNewer(null);
    onClose();
  };

  const save = async (form: Form) => {
    if (!editing || !current) {
      return (await act(() => addSecret({ data: form }), { done: `${form.name.trim()} added` })) !== false;
    }
    if (form.name.trim() === current.name && form.note.trim() === current.note && !form.value) return true;
    const answer = await act(async () => {
      const saved = await saveSecret({ data: { ...form, id: editing.id, version: current.version } });
      setNewer(saved.newer ?? null);
      return saved;
    });
    return answer !== false && !answer.newer;
  };

  const fields: FormField<Form>[] = [
    {
      id: "name",
      label: "Name",
      placeholder: "Vercel team token",
      check: ({ name }) => {
        if (!name.trim()) return "Give it a name.";
        return (
          secrets.some((secret) => secret.id !== editing?.id && secret.name === name.trim()) &&
          "Another secret has this name."
        );
      },
    },
    { id: "note", label: "Note", placeholder: "What it is for" },
    {
      id: "value",
      label: editing ? "New value" : "Value",
      as: "secret",
      placeholder: editing ? "Leave empty to keep the current one" : "",
      hint: "Never shown again.",
      check: editing ? undefined : required("value", "Type or paste the value."),
    },
  ];

  const whoSaved = people.find(({ id }) => id === newer?.by)?.name ?? "Someone";

  return (
    <QuickForm
      open={open}
      onClose={close}
      title={editing ? `Edit ${editing.name}` : "Add organization secret"}
      submit={newer ? "Save mine anyway" : editing ? "Save" : "Add secret"}
      start={() => ({ name: editing?.name ?? "", note: editing?.note ?? "", value: "" })}
      fields={fields}
      onSave={save}
    >
      {(form) => (
        <>
          {newer && (
            <Note icon="Warn" tone="warn">
              {whoSaved} saved this while you were editing. It is now called “{newer.name}”
              {newer.note ? `, with the note “${newer.note}”` : ", without a note"}. Nothing of yours is lost.
            </Note>
          )}
          {editing && editing.usedBy.length > 0 && form.name.trim() !== editing.name && (
            <Note icon="Warn" tone="warn">
              {editing.usedBy.join(", ")} finds it by its name. With another name, sending there fails until you give
              that connection a new token.
            </Note>
          )}
          {current && (
            <Changes
              list={[
                ["Name", current.name, form.name.trim()],
                ["Note", current.note, form.note.trim()],
                ["Value", null, form.value ? "New value" : null],
              ]}
            />
          )}
        </>
      )}
    </QuickForm>
  );
}
