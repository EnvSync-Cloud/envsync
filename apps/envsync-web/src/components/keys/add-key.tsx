import { useRequestActions } from "@/components/requests/use-request-actions";
import { Choice } from "@/components/ui/check";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextArea, TextField } from "@/components/ui/fields";
import { EnvMark } from "@/components/ui/marks";
import { useForm } from "@/components/ui/quick-form";
import { Note } from "@/components/ui/states";
import type { KeySets } from "@/data/keys.functions";
import type { Environment } from "@/data/session.functions";
import { parseDotenv } from "@/lib/dotenv";
import {
  clashProblem,
  KEY_LENGTH,
  type KeyKind,
  keyProblem,
  one,
  otherKind,
  toKeyName,
  VALUE_LENGTH,
  valueProblem,
} from "@/lib/keys";
import { useProject } from "@/lib/use-shell";

import { useKeyActions } from "./use-key-actions";
import { useOtherKeys } from "./use-other-keys";

type AddKeyProps = {
  open: boolean;
  onClose: () => void;
  kind: KeyKind;
  environments: Environment[];
  sets: KeySets;
  /** The environment ticked to begin with. */
  env: Environment;
  /** A key that is known already, when it is missing in `env`. */
  start?: string;
  /** Someone pasted several lines. */
  onImport: (text: string) => void;
  onAdded: (key: string, env: Environment) => void;
};

export function AddKey(props: AddKeyProps) {
  const { open, onClose, kind, environments, sets, env, start, onImport, onAdded } = props;
  const project = useProject();
  const { save } = useKeyActions();
  const requests = useRequestActions();
  const others = useOtherKeys(open, kind, environments);
  const { form, set, tried, setTried } = useForm(open, () => ({
    key: start ?? "",
    value: "",
    envs: [env.id],
    reason: "",
  }));
  const { key, value, reason } = form;
  const has = (all: KeySets | undefined, envId: string) => !!all?.[envId]?.some((item) => item.key === key);

  const picked = environments.filter((one) => form.envs.includes(one.id));
  const guarded = picked.filter((one) => one.isProtected);
  const direct = picked.filter((one) => !one.isProtected);
  const replaces = picked.filter((one) => has(sets, one.id));
  const taken = picked.find((one) => has(others, one.id));
  const clash = taken && clashProblem(key, otherKind(kind), taken.name);
  const problems = {
    key: keyProblem(key) ?? clash,
    value: valueProblem(value),
    envs: picked.length ? null : "Pick at least one environment.",
  };
  const title = `Add ${one(kind)}`;

  const submit = async () => {
    setTried(true);
    if (problems.key || problems.value || problems.envs) return false;
    const editFor = (at: Environment) =>
      ({ key, value, operation: has(sets, at.id) ? "UPDATE" : "CREATE" }) as const;
    for (const at of direct) {
      if (!(await save(at, kind, [editFor(at)], `${key} added to ${at.name}`))) return false;
    }
    for (const at of guarded) {
      const words = { title: `Add ${key}`, message: reason };
      const changes = [{ kind, ...editFor(at) }];
      if (!(await requests.create(at, { projectId: project.id, ...words, changes }))) return false;
    }
    if (direct[0]) onAdded(key, direct[0]);
    return true;
  };

  const paste = (text: string) => {
    if (/\n/.test(text.trim())) {
      onClose();
      onImport(text);
      return true;
    }
    if (!text.includes("=")) return false;
    const [line] = parseDotenv(text);
    if (!line) return false;
    set({ key: toKeyName(line.key), value: line.value });
    return true;
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={title}
      submit={guarded.length && !direct.length ? "Request change" : title}
      onSubmit={submit}
    >
      <TextField
        label="Key"
        mono
        autoFocus={!start}
        value={key}
        placeholder="DATABASE_URL"
        autoCapitalize="characters"
        maxLength={KEY_LENGTH}
        onChange={(next) => set({ key: toKeyName(next) })}
        error={(tried || !!clash) && problems.key}
        hint="Paste KEY=value to fill in both, or many lines to import them."
        onPaste={(event) => {
          if (paste(event.clipboardData.getData("text"))) event.preventDefault();
        }}
      />
      <TextArea
        label="Value"
        className="input hdx-mask"
        mono
        autoFocus={!!start}
        value={value}
        rows={2}
        onChange={(next) => set({ value: next })}
        error={(tried || value.length > VALUE_LENGTH) && problems.value}
      />
      <Field label="Environments" error={tried && problems.envs}>
        <div className="env-choices">
          {environments.map((one) => (
            <Choice
              key={one.id}
              checked={form.envs.includes(one.id)}
              onChange={(on) => set({ envs: on ? [...form.envs, one.id] : form.envs.filter((id) => id !== one.id) })}
              mark={<EnvMark color={one.color} closed={one.isProtected} />}
              label={one.name}
              hint={one.isProtected && "Protected. Opens a change request"}
            />
          ))}
        </div>
      </Field>
      {guarded.length > 0 && (
        <TextField
          label="Why is this needed?"
          value={reason}
          onChange={(next) => set({ reason: next })}
          placeholder="The reviewer reads this"
        />
      )}
      {replaces.length > 0 && (
        <Note icon="Warn" tone="warn">
          {key} is already in {replaces.map(({ name }) => name).join(" and ")}. This replaces its value there.
        </Note>
      )}
    </FormDialog>
  );
}
