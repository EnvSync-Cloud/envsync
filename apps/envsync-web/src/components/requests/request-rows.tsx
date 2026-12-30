import { Button, IconButton } from "@/components/ui/button";
import { Field, TextField } from "@/components/ui/fields";
import { Pick } from "@/components/ui/pick";
import {
  clashProblem,
  type KeyKind,
  keyProblem,
  type Operation,
  otherKind,
  toKeyName,
  valueProblem,
} from "@/lib/keys";
import type { Holds } from "@/lib/requests";

export type RequestRow = {
  id: number;
  kind: KeyKind;
  operation: Operation;
  key: string;
  value: string;
  /** It came from a snapshot. */
  filled?: boolean;
};

let last = 0;
export const newRow = (row: Partial<RequestRow> = {}): RequestRow => ({
  kind: "variables",
  operation: "CREATE",
  key: "",
  value: "",
  ...row,
  id: ++last,
});

export type Target = { name: string; holds: Holds };

/** What is wrong with each row's key and value. */
export function rowProblems(row: RequestRow, rows: RequestRow[], { name, holds }: Target) {
  const { kind, key, operation, value } = row;
  const has = (of: KeyKind) => holds[of].some((item) => item.key === key);
  const other = otherKind(kind);
  const clash = operation === "CREATE" && !!key && has(other) ? clashProblem(key, other, name) : null;
  const forKey = () => {
    if (operation !== "CREATE") return has(kind) ? null : "Pick a key.";
    return keyProblem(key) ?? (has(kind) ? `${key} is already in ${name}. Change it instead.` : clash);
  };
  const twice = !!key && rows.some((one) => one !== row && one.key === key);
  return {
    clash: !!clash,
    key: forKey() ?? (twice ? `${key} is on this list twice.` : null),
    value: operation === "DELETE" ? null : valueProblem(value),
  };
}

function valueHint({ filled, value }: RequestRow) {
  if (!filled) return undefined;
  return value ? "Filled in from the snapshot." : "Type the value. EnvSync can't read the old one.";
}

type RequestRowsProps = {
  rows: RequestRow[];
  target: Target;
  secrets: boolean;
  tried: boolean;
  onChange: (rows: RequestRow[]) => void;
};

export function RequestRows({ rows, target, secrets, tried, onChange }: RequestRowsProps) {
  const change = (id: number, next: Partial<RequestRow>) =>
    onChange(rows.map((row) => (row.id === id ? { ...row, ...next } : row)));
  return (
    <div className="rows-edit">
      {rows.map((row, index) => {
        const problems = rowProblems(row, rows, target);
        const keys = target.holds[row.kind].map(({ key }) => key).sort();
        return (
          <fieldset key={row.id}>
            <legend className="sr-only">Change {index + 1}</legend>
            <div className="rows-top">
              <Pick
                label="What to do"
                value={row.operation}
                onPick={(operation) => change(row.id, { operation, key: "" })}
                options={[
                  { value: "CREATE", label: "Add" },
                  { value: "UPDATE", label: "Change" },
                  { value: "DELETE", label: "Delete" },
                ]}
              />
              <Pick
                label="Kind"
                value={row.kind}
                onPick={(kind) => change(row.id, { kind, key: row.operation === "CREATE" ? row.key : "" })}
                options={[
                  { value: "variables", label: "Variable" },
                  ...(secrets ? [{ value: "secrets" as const, label: "Secret" }] : []),
                ]}
              />
              {rows.length > 1 && (
                <IconButton
                  icon="Trash"
                  label={`Remove change ${index + 1}`}
                  onClick={() => onChange(rows.filter((one) => one !== row))}
                />
              )}
            </div>
            {row.operation === "CREATE" ? (
              <TextField
                label="Key"
                mono
                value={row.key}
                placeholder="NEW_KEY"
                onChange={(key) => change(row.id, { key: toKeyName(key) })}
                error={(tried || problems.clash) && problems.key}
              />
            ) : (
              <Field label="Key" error={tried && problems.key}>
                <Pick
                  label="Key"
                  value={row.key}
                  placeholder={keys.length ? "Pick a key" : "Nothing here yet"}
                  disabled={!keys.length}
                  onPick={(key) => change(row.id, { key })}
                  options={keys.map((key) => ({ value: key, label: key }))}
                />
              </Field>
            )}
            {row.operation !== "DELETE" && (
              <TextField
                label="Value"
                mono
                className="hdx-mask"
                value={row.value}
                hint={valueHint(row)}
                onChange={(value) => change(row.id, { value })}
                error={tried && problems.value}
              />
            )}
          </fieldset>
        );
      })}
      <Button icon="Plus" onClick={() => onChange([...rows, newRow()])}>
        Add another change
      </Button>
    </div>
  );
}
