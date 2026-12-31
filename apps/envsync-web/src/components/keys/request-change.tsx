import { useState } from "react";

import { useRequestActions } from "@/components/requests/use-request-actions";
import { FormDialog } from "@/components/ui/dialog";
import { TextArea, TextField } from "@/components/ui/fields";
import { Sign } from "@/components/ui/marks";
import { useForm } from "@/components/ui/quick-form";
import type { Environment } from "@/data/session.functions";
import type { KeyEdit, KeyKind } from "@/lib/keys";
import { useProject } from "@/lib/use-shell";

/** A change to a protected environment that still needs its reason. */
export type Draft = { env: Environment; title: string; edits: KeyEdit[] };

type RequestChangeProps = { draft: Draft | null; kind: KeyKind; onClose: () => void; onDone: () => void };

export function RequestChange({ draft, kind, onClose, onDone }: RequestChangeProps) {
  const project = useProject();
  const requests = useRequestActions();
  // Keeps the words in place while the dialog fades out.
  const [last, setLast] = useState(draft);
  if (draft && draft !== last) setLast(draft);
  const { form, set, tried, setTried } = useForm(!!draft, () => ({ title: draft?.title ?? "", reason: "" }));
  const problem = !form.title.trim() && "Give the request a title.";

  const submit = async () => {
    setTried(true);
    if (problem || !draft) return false;
    const changes = draft.edits.map((edit) => ({ kind, ...edit }));
    const words = { title: form.title, message: form.reason };
    if (!(await requests.create(draft.env, { projectId: project.id, ...words, changes }))) return false;
    onDone();
    return true;
  };

  return (
    <FormDialog
      open={!!draft}
      onClose={onClose}
      title={`Request a change to ${last?.env.name}`}
      note="It is protected, so someone else approves the change before it applies."
      submit="Create request"
      onSubmit={submit}
    >
      <ul className="change-lines">
        {last?.edits.map(({ key, operation }) => (
          <li key={key}>
            <Sign of={operation} />
            <code>{key}</code>
          </li>
        ))}
      </ul>
      <TextField
        label="Title"
        autoFocus
        value={form.title}
        onChange={(title) => set({ title })}
        error={tried && problem}
      />
      <TextArea
        label="Why is this needed?"
        value={form.reason}
        onChange={(reason) => set({ reason })}
        placeholder="The reviewer reads this"
        hint="Leave it empty and the title is sent as the reason."
      />
    </FormDialog>
  );
}
