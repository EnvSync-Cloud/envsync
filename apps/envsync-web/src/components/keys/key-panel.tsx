import type { CSSProperties } from "react";

import { Button, IconButton } from "@/components/ui/button";
import { EnvMark, Time } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { Panel } from "@/components/ui/page";
import { SecretValue } from "@/components/ui/secret-value";
import { loadVersions, type Version } from "@/data/keys.functions";
import type { Colleague } from "@/data/projects.functions";
import type { Environment } from "@/data/session.functions";
import { copy } from "@/lib/copy";
import { type KeyKind, type KeyRow, rowInWords } from "@/lib/keys";
import { useLoaded } from "@/lib/use-loaded";
import { useAccess, useProject } from "@/lib/use-shell";
import type { StoredKey } from "@/server/keys.server";

import { EditValue } from "./edit-value";
import { KeyVersions } from "./key-versions";
import { LockedValue, OwnKeyNote } from "./own-key";
import { SyncLine } from "./sync-line";
import { useKeyActions } from "./use-key-actions";

type KeyPanelProps = {
  name: string | null;
  kind: KeyKind;
  env: Environment;
  item: StoredKey | undefined;
  row: KeyRow<Environment> | undefined;
  people: Colleague[];
  /** Set while the value is being edited. `before` is null when it can't be read. */
  editing: { before: string | null } | null;
  onEdit: () => void;
  onSave: (value: string) => Promise<unknown>;
  onCancel: () => void;
  onDelete: () => void;
  onAdd: () => void;
  onEnv: (env: Environment) => void;
  onClose: () => void;
};

/** Whoever saved the newest version, unless something changed the value without leaving one. */
function authorOf(item: StoredKey, [newest]: Version[] = []) {
  const gap = newest && new Date(item.at).getTime() - new Date(newest.at).getTime();
  return gap !== undefined && gap < 10_000 ? newest?.by : undefined;
}

export function KeyPanel(props: KeyPanelProps) {
  const { name, kind, env, item, row, people, editing } = props;
  const { onEdit, onSave, onCancel, onDelete, onAdd, onEnv, onClose } = props;
  const project = useProject();
  const can = useAccess();
  const { reveal, copyValue } = useKeyActions();
  const place = { projectId: project.id, envId: env.id, kind };
  const history = useLoaded(name && [project.id, env.id, kind, name].join("/"), item?.at, () =>
    loadVersions({ data: { place, key: name! } }),
  );
  if (!name) return null;

  const locked = kind === "secrets" && !project.managed;
  const readable = item && !locked;
  const author = item && authorOf(item, history.data);
  const by = author && (people.find((person) => person.id === author)?.name ?? "someone who left");

  const face = () => {
    if (locked) return <LockedValue />;
    if (kind === "variables") return <code className="hdx-mask">{item?.value}</code>;
    return <SecretValue key={`${env.id}/${item?.at}`} name={name} wrap load={() => reveal(env, name)} />;
  };
  const value = () => {
    if (!item) {
      return (
        <div className="value-missing">
          <p>
            {name} isn't in {env.name}.
          </p>
          {can.edit && (
            <Button icon="Plus" onClick={onAdd}>
              Add it to {env.name}
            </Button>
          )}
        </div>
      );
    }
    if (editing) return <EditValue env={env} before={editing.before} onSave={onSave} onCancel={onCancel} />;
    return (
      <>
        <div className="value-box">
          {face()}
          <span>
            {readable && (
              <IconButton icon="Copy" label="Copy the value" keys="y" onClick={() => copyValue(env, kind, item)} />
            )}
            {can.edit && (
              <IconButton
                icon="Edit"
                label={env.isProtected ? "Request a change" : "Edit the value"}
                keys="e"
                onClick={onEdit}
              />
            )}
          </span>
        </div>
        <p className="dim">
          {by ? `Changed by ${by}, ` : "Changed "}
          <Time at={item.at} />
        </p>
        {locked && <OwnKeyNote />}
      </>
    );
  };

  return (
    <Panel
      open
      onClose={onClose}
      name={`Details for ${name}`}
      title={<code title={name}>{name}</code>}
      actions={
        <>
          <IconButton icon="Copy" label="Copy the key" onClick={() => void copy(name, "Key")} />
          <Menu
            label={`More for ${name}`}
            acts={[
              readable && { label: "Copy value", icon: "Copy", keys: "y", run: () => copyValue(env, kind, item) },
              readable && {
                label: "Copy as KEY=value",
                icon: "Variable",
                run: () => copyValue(env, kind, item, true),
              },
              item &&
                can.edit && {
                  label: env.isProtected ? "Request delete" : `Delete from ${env.name}`,
                  icon: "Trash",
                  danger: true,
                  line: true,
                  run: onDelete,
                },
            ]}
          />
        </>
      }
    >
      {row && row.cells.length > 1 && (
        <section className="panel-part">
          <div
            className="env-tabs"
            role="tablist"
            aria-label="Environment"
            style={{ "--n": row.cells.length } as CSSProperties}
          >
            {row.cells.map(({ env: one }) => (
              <button
                key={one.id}
                type="button"
                role="tab"
                aria-selected={one.id === env.id}
                title={one.name}
                onClick={() => onEnv(one)}
              >
                <EnvMark color={one.color} closed={one.isProtected} />
                <span>{one.name}</span>
              </button>
            ))}
          </div>
          <SyncLine row={row} current={env.id} small />
          <p className="dim">{rowInWords(row)}</p>
        </section>
      )}
      <section className="panel-part">{value()}</section>
      <section className="panel-part">
        <h3>Version history</h3>
        <KeyVersions
          key={`${env.id}/${name}`}
          name={name}
          kind={kind}
          env={env}
          people={people}
          versions={history.data}
          problem={history.problem}
          onRetry={history.retry}
        />
      </section>
    </Panel>
  );
}
