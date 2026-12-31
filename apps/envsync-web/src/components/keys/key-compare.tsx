import type { CSSProperties, ReactNode } from "react";

import { Grid, type GridColumn } from "@/components/ui/grid";
import { EnvMark } from "@/components/ui/marks";
import type { Environment } from "@/data/session.functions";
import { type KeyKind, type KeyRow, rowInWords } from "@/lib/keys";

import { SyncLine } from "./sync-line";

type Row = KeyRow<Environment>;

type KeyCompareProps = {
  kind: KeyKind;
  environments: Environment[];
  rows: Row[];
  /** The key and environment the panel shows. */
  current: string | null;
  env: Environment;
  onOpen: (key: string, env: Environment) => void;
  empty: ReactNode;
};

/** Every key, environment by environment. */
export function KeyCompare({ kind, environments, rows, current, env, onOpen, empty }: KeyCompareProps) {
  const total = environments.length;
  const columns: GridColumn<Row>[] = [
    {
      id: "key",
      label: "Key",
      width: "minmax(170px, 1fr)",
      phone: "title",
      sort: (a, b) => a.key.localeCompare(b.key),
      cell: ({ key }) => <code title={key}>{key}</code>,
    },
    {
      id: "line",
      width: `minmax(${total * 96}px, ${total * 0.62}fr)`,
      phone: "meta",
      label: (
        <span className="sync-head" style={{ "--n": total } as CSSProperties}>
          {environments.map((one) => (
            <span key={one.id} title={one.name}>
              <EnvMark color={one.color} closed={one.isProtected} />
              <span>{one.name}</span>
            </span>
          ))}
        </span>
      ),
      cell: (row) => (
        <SyncLine
          row={row}
          current={current === row.key ? env.id : undefined}
          onPick={(one) => onOpen(row.key, one)}
        />
      ),
    },
    {
      id: "text",
      label: "In words",
      width: "minmax(130px, 0.5fr)",
      phone: "side",
      cell: (row) => (
        <span className="sync-text" data-warn={row.missing.length ? "" : undefined} title={rowInWords(row)}>
          {rowInWords(row)}
        </span>
      ),
    },
  ];
  const open = ({ key, cells }: Row) => {
    const here = cells.find((cell) => cell.env.id === env.id && cell.item);
    onOpen(key, (here ?? cells.find((cell) => cell.item))?.env ?? env);
  };
  return (
    <Grid
      label={`${kind} across environments`}
      className="sync-grid"
      rows={rows}
      id={(row) => row.key}
      columns={columns}
      current={current}
      onOpen={open}
      empty={empty}
    />
  );
}
