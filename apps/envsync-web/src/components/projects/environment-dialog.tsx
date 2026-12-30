import { useState } from "react";

import { Choice } from "@/components/ui/check";
import { Colors } from "@/components/ui/colors";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextField } from "@/components/ui/fields";
import { useForm } from "@/components/ui/quick-form";
import { saveEnvironment } from "@/data/projects.functions";
import type { Environment } from "@/data/session.functions";
import { freeColor } from "@/lib/colors";
import { environmentNameProblem } from "@/lib/names";
import { useAct, useProject } from "@/lib/use-shell";

type EnvironmentDialogProps = {
  open: boolean;
  /** The one being changed, or null for a new one. */
  editing: Environment | null;
  onClose: () => void;
};

export function EnvironmentDialog({ open, editing, onClose }: EnvironmentDialogProps) {
  const project = useProject();
  const act = useAct();
  // Keeps the words in place while the dialog fades out.
  const [last, setLast] = useState(editing);
  if (open && last !== editing) setLast(editing);
  const { form, set, tried, setTried } = useForm(open, () => ({
    name: editing?.name ?? "",
    color: editing?.color ?? (freeColor(project.environments) as string),
    isDefault: editing?.isDefault ?? false,
    isProtected: editing?.isProtected ?? false,
  }));
  const problem = environmentNameProblem(form.name, project.environments, last?.id);
  const save = async () => {
    setTried(true);
    if (problem) return false;
    const before = project.environments.find((env) => env.isDefault);
    const data = { ...form, projectId: project.id, id: last?.id, before };
    const saved = await act(() => saveEnvironment({ data }), {
      done: `${form.name.trim()} ${last ? "saved" : "created"}`,
    });
    return saved !== false;
  };
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={last ? `Edit ${last.name}` : "New environment"}
      submit={last ? "Save" : "Create environment"}
      onSubmit={save}
    >
      <TextField
        label="Name"
        autoFocus
        value={form.name}
        maxLength={60}
        placeholder="QA"
        onChange={(name) => set({ name })}
        error={tried && problem}
      />
      <Field label="Color">
        <Colors value={form.color} onPick={(color) => set({ color })} />
      </Field>
      <div>
        <Choice
          as="switch"
          checked={form.isProtected}
          onChange={(isProtected) => set({ isProtected })}
          label="Protected"
          hint="Changes require review before apply"
        />
        <Choice
          as="switch"
          checked={form.isDefault}
          disabled={last?.isDefault}
          onChange={(isDefault) => set({ isDefault })}
          label="Default"
          hint={
            last?.isDefault
              ? "Make another environment the default to change this"
              : "New workflows land here first"
          }
        />
      </div>
    </FormDialog>
  );
}
