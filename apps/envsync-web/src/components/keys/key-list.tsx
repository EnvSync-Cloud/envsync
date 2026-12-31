import type { ReactNode } from "react";

import { Grid, type GridColumn } from "@/components/ui/grid";
import { Time } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { SecretValue } from "@/components/ui/secret-value";
import type { Environment } from "@/data/session.functions";
import { copy } from "@/lib/copy";
import type { KeyKind } from "@/lib/keys";
import { useAccess, useProject } from "@/lib/use-shell";
import type { StoredKey } from "@/server/keys.server";

import { LockedValue } from "./own-key";
import { useKeyActions } from "./use-key-actions";

type KeyListProps = {
  kind: KeyKind;
  env: Environment;
  rows: StoredKey[];
  picked: string[];
  onPicked: (keys: string[]) => void;
  /** The key the panel shows. */
  current: string | null;
  onOpen: (key: string) => void;
  onEdit: (item: StoredKey) => void;
  onDelete: (key: string) => void;
  empty: ReactNode;
};

/** The keys of one environment. */
export function KeyList(props: KeyListProps) {
  const { kind, env, rows, picked, onPicked, current, onOpen, onEdit, onDelete, empty } = props;
  const project = useProject();
  const can = useAccess();
  const { reveal, copyValue } = useKeyActions();
  const locked = kind === "secrets" && !project.managed;

  const columns: GridColumn<StoredKey>[] = [
    {
      id: "key",
      label: "Key",
      width: "minmax(180px, 1.3fr)",
      phone: "title",
      sort: (a, b) => a.key.localeCompare(b.key),
      cell: ({ key }) => <code title={key}>{key}</code>,
    },
    {
      id: "value",
      label: "Value",
      width: "minmax(140px, 1.2fr)",
      phone: "meta",
      cell: ({ key, value, at }) => {
        if (locked) return <LockedValue />;
        if (kind === "secrets") return <SecretValue key={at} name={key} load={() => reveal(env, key)} />;
        return (
          <code className="hdx-mask" title={value}>
            {value}
          </code>
        );
      },
    },
    {
      id: "at",
      label: "Changed",
      width: "100px",
      sort: (a, b) => b.at.localeCompare(a.at),
      cell: ({ at }) => (
        <span className="dim">
          <Time at={at} />
        </span>
      ),
    },
    {
      id: "acts",
      label: "",
      width: "34px",
      align: "end",
      phone: "side",
      cell: (item) => (
        <Menu
          className="hover-act"
          label={`More for ${item.key}`}
          acts={[
            !locked && { label: "Copy value", icon: "Copy", keys: "y", run: () => copyValue(env, kind, item) },
            { label: "Copy key", icon: "Variable", run: () => void copy(item.key, "Key") },
            { label: "Version history", icon: "Rollback", run: () => onOpen(item.key) },
            can.edit && {
              label: env.isProtected ? "Request change" : "Edit value",
              icon: "Edit",
              keys: "e",
              line: true,
              run: () => onEdit(item),
            },
            can.edit && {
              label: env.isProtected ? "Request delete" : "Delete",
              icon: "Trash",
              danger: true,
              run: () => onDelete(item.key),
            },
          ]}
        />
      ),
    },
  ];

  return (
    <Grid
      label={`${kind} in ${env.name}`}
      rows={rows}
      id={(item) => item.key}
      columns={columns}
      picked={picked}
      onPicked={onPicked}
      current={current}
      onOpen={(item) => onOpen(item.key)}
      onRowKey={(event, item) => {
        if (event.key === "e" && can.edit) onEdit(item);
        else if (event.key === "y" && !locked) copyValue(env, kind, item);
        else return;
        event.preventDefault();
      }}
      empty={empty}
    />
  );
}
