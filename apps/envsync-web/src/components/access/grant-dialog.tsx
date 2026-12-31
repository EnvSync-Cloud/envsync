import { FormDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/fields";
import { Pick, Segments } from "@/components/ui/pick";
import { useForm } from "@/components/ui/quick-form";
import { grantAccess, type ProjectAccess } from "@/data/access.functions";
import { count } from "@/lib/format";
import { useAct, useProject } from "@/lib/use-shell";

import { type Level, LEVELS, type Subject } from "./grants";
import { nameOf } from "./grants-table";

const EVERY = "all";
type Form = Subject & { level: Level; env: string };
const start = (): Form => ({ type: "user", subject: "", level: "viewer", env: EVERY });

type GrantDialogProps = { open: boolean; onClose: () => void; access: ProjectAccess };

export function GrantDialog({ open, onClose, access }: GrantDialogProps) {
  const project = useProject();
  const act = useAct();
  const { form, set, tried, setTried } = useForm(open, start);
  const { type, subject, level } = form;
  const env = form.env === EVERY ? null : form.env;
  const already = access.grants.find((one) => one.type === type && one.subject === subject && one.env === env);
  const options =
    type === "user"
      ? access.people.map(({ id, name, email }) => ({ value: id, label: name, hint: email }))
      : access.teams.map(({ id, name, size }) => ({
          value: id,
          label: name,
          hint: count(size, "person", "people"),
        }));
  const kind = type === "user" ? "Person" : "Team";

  const save = async () => {
    setTried(true);
    if (!subject || already) return false;
    const given = await act(
      () => grantAccess({ data: { projectId: project.id, type, subject, env, level } }),
      { done: `${nameOf(access, form)} can get in now` },
    );
    return given !== false;
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={`Grant access to ${project.name}`}
      submit="Grant access"
      onSubmit={save}
    >
      <Segments
        label="Give it to"
        value={type}
        onPick={(next) => set({ type: next, subject: "" })}
        options={[
          { value: "user", label: "A person" },
          { value: "team", label: "A team" },
        ]}
      />
      <Field label={kind} error={tried && !subject && "Pick who gets access."}>
        <Pick
          label={kind}
          value={subject}
          placeholder={options.length ? "Pick one" : "Nobody to pick yet"}
          disabled={!options.length}
          onPick={(next) => set({ subject: next })}
          options={options}
        />
      </Field>
      <Field
        label="Where"
        error={
          already &&
          `${nameOf(access, already)} already has access there, as ${already.level}. Change it in the list, or pick another place.`
        }
        hint="One person or team can have a grant for the project and others for single environments."
      >
        <Pick
          label="Where"
          value={form.env}
          onPick={(next) => set({ env: next })}
          options={[
            { value: EVERY, label: "Every environment" },
            ...project.environments.map((one) => ({
              value: one.id,
              label: `Only ${one.name}`,
              color: one.color,
              protected: one.isProtected,
            })),
          ]}
        />
      </Field>
      <Field label="Access">
        <Pick label="Access" value={level} onPick={(next) => set({ level: next })} options={LEVELS} />
      </Field>
    </FormDialog>
  );
}
