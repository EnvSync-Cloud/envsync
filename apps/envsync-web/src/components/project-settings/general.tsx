import { useState } from "react";

import { Button, IconButton } from "@/components/ui/button";
import { TextArea, TextField } from "@/components/ui/fields";
import { Section } from "@/components/ui/states";
import { saveProject } from "@/data/project-settings.functions";
import { copy } from "@/lib/copy";
import { descriptionProblem, PROJECT_DESCRIPTION, PROJECT_NAME, projectNameProblem } from "@/lib/names";
import { useBusy } from "@/lib/use-busy";
import { useAccess, useAct, useProject, useShell } from "@/lib/use-shell";

export function General() {
  const { id, name, description } = useProject();
  const { projects } = useShell();
  const can = useAccess();
  const act = useAct();
  const [busy, run] = useBusy();
  const [draft, setDraft] = useState<{ name: string; description: string } | null>(null);
  const form = draft ?? { name, description };
  const changed = form.name !== name || form.description !== description;
  // A project from before these rules may keep its name.
  const badName = form.name !== name && projectNameProblem(form.name, projects, id);
  const badDescription = form.description !== description && descriptionProblem(form.description);
  const blocked = !changed || !!badName || !!badDescription;
  const save = () =>
    run(async () => {
      const saved = await act(() => saveProject({ data: { id, ...form } }), { done: "Project saved" });
      if (saved !== false) setDraft(null);
    });

  return (
    <Section
      id="general"
      title="General"
      note={can.projects ? "How the project shows up for everyone." : "Only Org Admins can change these."}
    >
      <form
        className="card"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!blocked) void save();
        }}
      >
        <TextField
          label="Name"
          value={form.name}
          disabled={!can.projects}
          aside={changed && `${form.name.length} of ${PROJECT_NAME}`}
          onChange={(next) => setDraft({ ...form, name: next })}
          error={badName}
        />
        <TextArea
          label="Description"
          rows={2}
          value={form.description}
          disabled={!can.projects}
          aside={changed && `${form.description.length} of ${PROJECT_DESCRIPTION}`}
          onChange={(next) => setDraft({ ...form, description: next })}
          error={badDescription}
        />
        <div className="card-foot split-foot">
          <span className="dim">
            Project ID <code>{id}</code>
            <IconButton icon="Copy" label="Copy the project ID" onClick={() => void copy(id, "Project ID")} />
          </span>
          {changed && (
            <Button look="ghost" onClick={() => setDraft(null)}>
              Discard
            </Button>
          )}
          <Button type="submit" look="main" disabled={blocked} busy={busy && "Saving…"}>
            Save
          </Button>
        </div>
      </form>
    </Section>
  );
}
