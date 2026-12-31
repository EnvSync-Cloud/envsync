import { use } from "react";

import { PlaceName, usePlaceOptions } from "@/components/brand/place-name";
import { IconButton } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/fields";
import { Panel } from "@/components/ui/page";
import { Pick } from "@/components/ui/pick";
import { useForm } from "@/components/ui/quick-form";
import { Facts } from "@/components/ui/states";
import { createReference, loadVariableNames, type Reference } from "@/data/token-vault.functions";
import { copy } from "@/lib/copy";
import { useLoaded } from "@/lib/use-loaded";
import { useAct, useShell } from "@/lib/use-shell";

type PanelProps = { references: Promise<Reference[]>; open: string; onClose: () => void };

export function ReferencePanel({ references, open, onClose }: PanelProps) {
  const found = use(references).find(({ id }) => id === open);
  if (!found) return null;
  const { id, key, project, env } = found;
  return (
    <Panel open onClose={onClose} name={key} title={<span className="cut">{key}</span>}>
      <div className="panel-part">
        <h3>Give this to your agent</h3>
        <div className="value-box">
          <code>{id}</code>
          <IconButton icon="Copy" label="Copy the reference" onClick={() => copy(id, "Reference")} />
        </div>
        <p className="dim">It works only as a stand-in. The value stays in EnvSync.</p>
      </div>
      <div className="panel-part">
        <Facts
          facts={[
            ["Stands for", <code className="wrap">{key}</code>],
            ["Where", <PlaceName project={project} env={env} both />],
          ]}
        />
      </div>
    </Panel>
  );
}

export function NewReference({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { projects } = useShell();
  const places = usePlaceOptions();
  const act = useAct();
  const { form, set, tried, setTried } = useForm(open, () => ({
    project: projects[0]?.id ?? "",
    env: projects[0]?.environments[0]?.id ?? "",
    key: "",
  }));
  const { project, env, key } = form;
  const names = useLoaded(open && env ? env : null, 0, () => loadVariableNames({ data: { project, env } }));
  const options = (names.data ?? []).map((name) => ({ value: name, label: name }));
  const empty = names.data ? "No variables there yet" : "Loading…";

  const submit = async () => {
    setTried(true);
    if (!env || !key) return false;
    const made = await act(() => createReference({ data: form }), {
      done: "Reference created",
      description: "Open it to copy what your agent needs.",
    });
    return made !== false;
  };
  return (
    <FormDialog open={open} onClose={onClose} title="New reference" submit="Create reference" onSubmit={submit}>
      <div className="pair">
        <Field label="Project">
          <Pick
            label="Project"
            value={project}
            onPick={(next) => set({ project: next, env: places.environments(next)[0]?.value ?? "", key: "" })}
            options={places.projects}
          />
        </Field>
        <Field label="Environment" error={tried && !env && "Pick an environment."}>
          <Pick
            label="Environment"
            value={env}
            placeholder="Pick one"
            onPick={(next) => set({ env: next, key: "" })}
            options={places.environments(project)}
          />
        </Field>
      </div>
      <Field
        label="Variable"
        hint="Agents ask for secrets by name when they need one, so those have no reference."
        error={names.problem ?? (tried && !key && "Pick the variable it stands for.")}
      >
        <Pick
          label="Variable"
          value={key}
          placeholder={options.length ? "Pick one" : empty}
          disabled={!options.length}
          onPick={(next) => set({ key: next })}
          options={options}
        />
      </Field>
    </FormDialog>
  );
}
