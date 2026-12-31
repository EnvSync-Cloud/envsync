import { useEffect, useMemo } from "react";

import { Button } from "@/components/ui/button";
import { Check } from "@/components/ui/check";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextArea, TextField } from "@/components/ui/fields";
import { Sign } from "@/components/ui/marks";
import { Pick, Segments } from "@/components/ui/pick";
import { useForm } from "@/components/ui/quick-form";
import { Empty, Note, Skeleton } from "@/components/ui/states";
import { type KeySets, loadKeys } from "@/data/keys.functions";
import { loadChanges, loadHistory } from "@/data/recovery.functions";
import type { Environment, Project } from "@/data/session.functions";
import { count } from "@/lib/format";
import { type KeyKind, one, otherKind } from "@/lib/keys";
import { type Holds, type Promotable, promotionOf } from "@/lib/requests";
import { useLoaded } from "@/lib/use-loaded";
import { useShell } from "@/lib/use-shell";

import { newRow, RequestRows, rowProblems } from "./request-rows";
import { useRequestActions } from "./use-request-actions";

/** A snapshot whose values the request should bring back: one key of it, or everything. */
export type SnapshotStart = { env: string; kind: KeyKind; snapshot: string; key?: string };

function useHolds(open: boolean, project: Project) {
  const envIds = project.environments.map(({ id }) => id);
  const { data, problem, retry } = useLoaded(open ? project.id : null, null, async () => {
    const read = (kind: KeyKind) => loadKeys({ data: { projectId: project.id, envIds, kind } });
    const [variables, secrets] = await Promise.all([read("variables"), project.secrets ? read("secrets") : ({} as KeySets)]);
    return { variables, secrets };
  });
  const of = (envId: string): Holds => ({
    variables: data?.variables[envId] ?? [],
    secrets: data?.secrets[envId] ?? [],
  });
  return { data, problem, retry, of };
}

/** The changes that would bring a snapshot back, with a title that says so. */
function useSnapshot(project: Project, start: SnapshotStart | null) {
  const id = start && [start.env, start.kind, start.snapshot, start.key].join("/");
  return useLoaded(id, null, async () => {
    const { env, kind, snapshot, key } = start!;
    const place = { projectId: project.id, envId: env, kind };
    const [changes, history] = await Promise.all([
      loadChanges({ data: { ...place, snapshot, against: null } }),
      key ? null : loadHistory({ data: { ...place, range: {} } }),
    ]);
    const message = history?.items.find((one) => one.id === snapshot)?.message;
    return {
      title: key ? `Put ${key} back` : message ? `Back to “${message}”` : "Back to an earlier snapshot",
      rows: changes
        .filter((one) => !key || one.key === key)
        .map(({ key: name, change, after }) =>
          newRow({ kind, key: name, operation: change, value: after ?? "", filled: true }),
        ),
    };
  });
}

/** Into the first protected environment, from the last of the others. */
function beginWith({ id, environments }: Project) {
  const to = environments.find((env) => env.isProtected) ?? environments[0];
  return {
    project: id,
    mode: environments.length > 1 ? ("promotion" as const) : ("direct" as const),
    env: to?.id ?? "",
    from: environments.filter((env) => env !== to).at(-1)?.id ?? to?.id ?? "",
    rows: [newRow()],
    off: null as string[] | null,
  };
}

const idOf = ({ kind, key }: Pick<Promotable, "kind" | "key">) => `${kind}/${key}`;
const optionsFor = (list: Environment[]) =>
  list.map((env) => ({ value: env.id, label: env.name, color: env.color, protected: env.isProtected }));

type CreateRequestProps = {
  open: boolean;
  onClose: () => void;
  project: Project;
  /** On the page with every project, where the project is part of the question. */
  choose: boolean;
  start: SnapshotStart | null;
  onDone: (id: string) => void;
};

export function CreateRequest({ open, onClose, project: first, choose, start, onDone }: CreateRequestProps) {
  const { projects } = useShell();
  const requests = useRequestActions();
  const { form, set, tried, setTried } = useForm(open, () => ({
    ...beginWith(first),
    ...(start && { mode: "direct" as const, env: start.env }),
    title: "",
    message: "",
  }));
  const project = projects.find((one) => one.id === form.project) ?? first;
  const holds = useHolds(open, project);
  const snapshot = useSnapshot(first, open ? start : null);
  useEffect(() => {
    if (!open || !snapshot.data) return;
    const { title, rows } = snapshot.data;
    set({ title, rows: rows.length ? rows : [newRow()] });
  }, [open, snapshot.data]);

  const targets = project.environments.filter((env) => env.isProtected);
  const to = targets.find((env) => env.id === form.env) ?? targets[0];
  const promoting = form.mode === "promotion";
  const list = useMemo(
    () => (to && form.from !== to.id ? promotionOf(holds.of(form.from), holds.of(to.id)) : []),
    [holds.data, project.id, form.from, to?.id],
  );
  // Whether these secrets differ can't be known, so replacing one is left to the person.
  const replaced = list.filter((item) => item.kind === "secrets" && item.operation === "UPDATE").map(idOf);
  const off = form.off ?? replaced;
  const ticked = list.filter((item) => !item.clash && !off.includes(idOf(item)));
  const whole = ticked.length === list.length;
  const stuck = promoting && !project.managed && !whole && ticked.some((item) => item.kind === "secrets");
  const target = to && { name: to.name, holds: holds.of(to.id) };
  const problems = {
    title: !form.title.trim() && "Give the request a title.",
    message: !form.message.trim() && "Say why. The person who decides reads this.",
  };
  const waiting = !holds.data || (!!start && !snapshot.data && !snapshot.problem);

  const submit = async () => {
    setTried(true);
    if (problems.title || problems.message || !to || !target) return false;
    const words = { projectId: project.id, title: form.title, message: form.message };
    if (promoting) {
      const only = whole ? null : ticked.map(({ kind, key, operation }) => ({ kind, key, operation }));
      const id = await requests.promote(to, { ...words, fromId: form.from, only });
      if (id) onDone(id);
      return !!id;
    }
    const wrong = form.rows.some((row) => {
      const { key, value } = rowProblems(row, form.rows, target);
      return key || value;
    });
    if (wrong) return false;
    const changes = form.rows.map(({ kind, key, operation, value }) => ({
      kind,
      key,
      operation,
      value: operation === "DELETE" ? undefined : value,
    }));
    const id = await requests.create(to, { ...words, changes });
    if (id) onDone(id);
    return !!id;
  };

  const pickTarget = (env: string) => {
    const from = form.from === env ? (project.environments.find((one) => one.id !== env)?.id ?? env) : form.from;
    set({ env, from, off: null });
  };

  const changes = () => {
    if (holds.problem) {
      return (
        <Note icon="Warn" tone="warn" action={<Button onClick={holds.retry}>Try again</Button>}>
          The keys couldn't be loaded. {holds.problem}
        </Note>
      );
    }
    if (waiting) return <Skeleton rows={3} />;
    if (!promoting) {
      return (
        <RequestRows
          rows={form.rows}
          target={target!}
          secrets={project.secrets}
          tried={tried}
          onChange={(rows) => set({ rows })}
        />
      );
    }
    return (
      <>
        <PromotionList
          list={list}
          off={off}
          count={ticked.length}
          hint={
            replaced.length > 0 && `Secrets that already have their own value in ${to?.name} start unticked.`
          }
          onChange={(next) => set({ off: next })}
        />
        {stuck && (
          <Note icon="Lock" tone="warn">
            Only you hold the key to this project, so EnvSync can't take some of its secrets along. Tick everything,
            or untick every secret.
          </Note>
        )}
      </>
    );
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      wide
      title="Create request"
      note={`Ask for a change to ${project.name}. Someone approves it before it applies.`}
      submit="Create request"
      blocked={!to || waiting || stuck || (promoting && !ticked.length)}
      onSubmit={submit}
    >
      {choose && (
        <Field label="Project">
          <Pick
            label="Project"
            value={project.id}
            onPick={(id) => set(beginWith(projects.find((one) => one.id === id)!))}
            options={projects.map((one) => ({ value: one.id, label: one.name }))}
          />
        </Field>
      )}
      <Segments
        label="Kind of request"
        value={form.mode}
        onPick={(mode) => set({ mode })}
        options={[
          { value: "promotion", label: "Promote an environment" },
          { value: "direct", label: "Write the changes" },
        ]}
      />
      {to ? (
        <>
          <div className="pair">
            {promoting && (
              <Field label="From">
                <Pick
                  label="From"
                  value={form.from}
                  onPick={(from) => set({ from, off: null })}
                  options={optionsFor(project.environments.filter((env) => env !== to))}
                />
              </Field>
            )}
            <Field label={promoting ? "To" : "Environment"}>
              <Pick
                label={promoting ? "To" : "Environment"}
                value={to.id}
                onPick={pickTarget}
                options={optionsFor(targets)}
              />
            </Field>
          </div>
          {changes()}
          <TextField
            label="Title"
            autoFocus
            value={form.title}
            onChange={(title) => set({ title })}
            placeholder={
              promoting ? `Ship ${count(ticked.length, "change")} to ${to.name}` : "Give checkout more time"
            }
            error={tried && problems.title}
          />
          <TextArea
            label="Why is this needed?"
            value={form.message}
            onChange={(message) => set({ message })}
            placeholder="The reviewer reads this"
            error={tried && problems.message}
          />
        </>
      ) : (
        <Empty icon="Policy" title="No protected environment">
          A request is for a protected environment. Everywhere else in {project.name}, changes apply right away.
        </Empty>
      )}
    </FormDialog>
  );
}

type PromotionListProps = {
  list: Promotable[];
  off: string[];
  count: number;
  hint: string | false;
  onChange: (off: string[]) => void;
};

function PromotionList({ list, off, count: ticked, hint, onChange }: PromotionListProps) {
  return (
    <Field label="What would change" aside={list.length > 0 && `${ticked} of ${list.length}`} hint={hint}>
      {list.length ? (
        <ul className="import-list">
          {list.map((item) => {
            const { kind, key, operation, clash } = item;
            const id = idOf(item);
            const on = !clash && !off.includes(id);
            return (
              <li key={id} data-off={!on || undefined}>
                <Check
                  checked={on}
                  disabled={clash}
                  label={`Include ${key}`}
                  onChange={() => onChange(on ? [...off, id] : off.filter((other) => other !== id))}
                />
                <code title={key}>{key}</code>
                <span>
                  {clash ? (
                    <em>Already a {one(otherKind(kind))} there</em>
                  ) : (
                    <>
                      <Sign of={operation} /> {kind === "secrets" ? "Secret" : "Variable"}
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="nothing">They already match. There is nothing to promote.</p>
      )}
    </Field>
  );
}
