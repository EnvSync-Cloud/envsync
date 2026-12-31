import { useMemo } from "react";

import { useRequestActions } from "@/components/requests/use-request-actions";
import { Button } from "@/components/ui/button";
import { Check } from "@/components/ui/check";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextArea } from "@/components/ui/fields";
import { Sign } from "@/components/ui/marks";
import { Pick } from "@/components/ui/pick";
import { useForm } from "@/components/ui/quick-form";
import type { KeySets } from "@/data/keys.functions";
import type { Environment } from "@/data/session.functions";
import { parseDotenv } from "@/lib/dotenv";
import { count } from "@/lib/format";
import { BATCH, countKeys, type KeyKind, one, otherKind } from "@/lib/keys";
import { useProject } from "@/lib/use-shell";

import { useKeyActions } from "./use-key-actions";
import { useOtherKeys } from "./use-other-keys";

const LOOKS_SECRET = /secret|password|token|key|auth|credential|private|jwt/i;

type ImportKeysProps = {
  open: boolean;
  onClose: () => void;
  kind: KeyKind;
  environments: Environment[];
  sets: KeySets;
  env: Environment;
  start: string;
};

export function ImportKeys({ open, onClose, kind, environments, sets, env, start }: ImportKeysProps) {
  const project = useProject();
  const { save } = useKeyActions();
  const requests = useRequestActions();
  const others = useOtherKeys(open, kind, environments);
  const { form, set } = useForm(open, () => ({
    text: start,
    env: env.id,
    off: [] as string[],
    kinds: {} as Record<string, KeyKind>,
  }));
  const into = environments.find((one) => one.id === form.env) ?? env;

  const lines = useMemo(() => {
    const parsed = parseDotenv(form.text);
    const last = new Map(parsed.map((line, index) => [line.key, index]));
    const stored = (all: KeySets | undefined, key: string) => all?.[into.id]?.find((item) => item.key === key);
    return parsed.map((line, index) => {
      const guess = LOOKS_SECRET.test(line.key) ? "secrets" : kind;
      const as = project.secrets ? (form.kinds[line.key] ?? guess) : "variables";
      const [mine, theirs] = as === kind ? [sets, others] : [others, sets];
      const before = stored(mine, line.key);
      const problem =
        line.problem ??
        (last.get(line.key) !== index ? "Repeated below" : null) ??
        (stored(theirs, line.key) ? `Already a ${one(otherKind(as))} here` : null);
      // Only a variable can be the same as before: nobody sees what a secret holds.
      const same = !problem && before?.value === line.value;
      return { ...line, as, problem, same, isNew: !before, switches: !line.problem };
    });
  }, [form.text, form.kinds, sets, others, into.id, project.secrets, kind]);

  const usable = lines.filter((line) => !line.problem && !line.same);
  const ticked = usable.filter((line) => !form.off.includes(line.key));
  const skipped = lines.filter((line) => line.problem).length;
  const unchanged = lines.filter((line) => line.same).length;
  const tooMany = ticked.length > BATCH;
  const mixed = new Set(ticked.map((line) => line.as)).size > 1;
  const inWords = mixed ? count(ticked.length, "key") : countKeys(ticked.length, ticked[0]?.as ?? kind);

  const submit = async () => {
    const changes = ticked.map(({ as, key, value, isNew }) => ({
      kind: as,
      key,
      value,
      operation: isNew ? ("CREATE" as const) : ("UPDATE" as const),
    }));
    if (into.isProtected) {
      const words = { title: `Import ${inWords}`, message: "Pasted from a .env file." };
      return !!(await requests.create(into, { projectId: project.id, ...words, changes }));
    }
    for (const as of ["variables", "secrets"] as const) {
      const edits = changes.filter((change) => change.kind === as);
      const done = `${countKeys(edits.length, as)} imported to ${into.name}`;
      if (edits.length && !(await save(into, as, edits, done))) return false;
    }
    return true;
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      wide
      title={`Import ${kind}`}
      note="Paste the contents of a .env file. Nothing changes until you press the button."
      submit={`${into.isProtected ? "Request" : "Import"} ${ticked.length ? inWords : kind}`}
      blocked={!ticked.length || tooMany || !others}
      onSubmit={submit}
    >
      <Field label="Into">
        <Pick
          label="Environment"
          value={into.id}
          onPick={(next) => set({ env: next })}
          options={environments.map((one) => ({
            value: one.id,
            label: one.name,
            color: one.color,
            protected: one.isProtected,
            hint: one.isProtected ? "Protected. Opens a change request" : undefined,
          }))}
        />
      </Field>
      <TextArea
        label="Lines"
        className="input hdx-mask"
        mono
        autoFocus
        rows={5}
        value={form.text}
        placeholder={"DATABASE_URL=made-up-value\nREDIS_URL=another-made-up-value"}
        onChange={(text) => set({ text })}
        aside={lines.length > 0 && count(lines.length, "line")}
        error={
          tooMany &&
          `One import takes up to ${BATCH} keys and ${ticked.length} are ticked. Untick some, or paste the rest afterwards.`
        }
        hint="Lines that start with # are skipped."
      />
      {lines.length > 0 && (
        <Field
          label="What will happen"
          aside={[skipped && `${count(skipped, "line")} skipped`, unchanged && `${unchanged} unchanged`]
            .filter(Boolean)
            .join(", ")}
          hint={
            project.secrets &&
            "Press Variable or Secret on a line to switch it. Names with words like key, token or password start as secrets."
          }
        >
          <ul className="import-list" data-kinds={project.secrets || undefined}>
            {lines.map(({ line, key, as, problem, same, isNew, switches }) => {
              const fixed = !!problem || same;
              const on = !fixed && !form.off.includes(key);
              return (
                <li key={line} data-off={!on || undefined}>
                  <Check
                    checked={on}
                    disabled={fixed}
                    label={`Import ${key}`}
                    onChange={() => set({ off: on ? [...form.off, key] : form.off.filter((one) => one !== key) })}
                  />
                  <code title={key}>{key}</code>
                  {project.secrets &&
                    (switches ? (
                      <Button
                        look="ghost"
                        className="kind-switch"
                        aria-label={`${key} is a ${one(as)}. Make it a ${one(otherKind(as))}`}
                        onClick={() => set({ kinds: { ...form.kinds, [key]: otherKind(as) } })}
                      >
                        {as === "secrets" ? "Secret" : "Variable"}
                      </Button>
                    ) : (
                      <i />
                    ))}
                  <span>
                    {problem ? (
                      <em>{problem}</em>
                    ) : same ? (
                      "No change"
                    ) : (
                      <>
                        <Sign of={isNew ? "CREATE" : "UPDATE"} /> {isNew ? "New" : "Replaces the value"}
                      </>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </Field>
      )}
    </FormDialog>
  );
}
