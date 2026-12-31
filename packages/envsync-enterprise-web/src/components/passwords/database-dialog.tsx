import { type FormField, QuickForm, required } from "@shell/components/ui/quick-form";
import { Note } from "@shell/components/ui/states";
import { useAct } from "@shell/lib/use-shell";

import { addDatabase, updateDatabase } from "../../data/temporary-passwords.functions";
import { type Database, type DatabaseForm, type Kind, kinds, limitOptions, needsPassword } from "./databases";

type DatabaseDialogProps = {
  open: boolean;
  onClose: () => void;
  hosts: string[];
  editing: Database | null;
};

const EMPTY: DatabaseForm = {
  kind: "postgres",
  name: "",
  host: "",
  port: kinds.postgres.port,
  database: "",
  minutes: "60",
  ssl: true,
  admin: "",
  password: "",
};

export function DatabaseDialog({ open, onClose, hosts, editing }: DatabaseDialogProps) {
  const act = useAct();
  const askPassword = (form: DatabaseForm) => !editing || needsPassword(form, editing);

  const fields: FormField<DatabaseForm>[] = [
    {
      id: "kind",
      label: "Type",
      as: "tabs",
      show: () => !editing,
      options: Object.entries(kinds).map(([value, { name }]) => ({ value, label: name })),
      then: (kind) => ({ port: kinds[kind as Kind].port }),
    },
    { id: "name", label: "Name", placeholder: "Shop database, read only", check: required("name", "Give it a name.") },
    {
      id: "host",
      label: "Address",
      as: "code",
      half: true,
      placeholder: "db.company.internal",
      check: ({ host }) => {
        if (!host.trim()) return "Where does it run?";
        return /[:/\s]/.test(host.trim()) && "Only the name, without https:// or a port.";
      },
      hint: ({ host }) =>
        host.trim() && !hosts.includes(host.trim().toLowerCase()) && "Saving also puts it on the allowed list.",
    },
    {
      id: "port",
      label: "Port",
      as: "number",
      half: true,
      check: ({ port }) => (!Number(port) || Number(port) > 65535) && "Use a number up to 65535.",
    },
    { id: "database", label: "Database", as: "code", half: true, check: required("database", "Name the database.") },
    {
      id: "minutes",
      label: "Each password lasts up to",
      as: "pick",
      half: true,
      options: limitOptions(editing?.minutes),
    },
    {
      id: "admin",
      label: "User that may make others",
      as: "code",
      half: true,
      check: required("admin", "Name the user."),
    },
    {
      id: "password",
      label: "Its password",
      as: "secret",
      half: true,
      show: askPassword,
      hint: editing && "Needed again to change anything but the name.",
      check: required("password", "Type its password."),
    },
    {
      id: "ssl",
      label: "Encrypt the connection",
      as: "switch",
      hint: "Leave this on unless the database can't do it.",
    },
  ];

  const save = async (form: DatabaseForm) => {
    const saved = editing
      ? await act(
          () => updateDatabase({ data: { id: editing.id, form: askPassword(form) ? form : { ...form, password: "" } } }),
          { done: "Saved" },
        )
      : await act(() => addDatabase({ data: form }), {
          done: `${form.name.trim()} added`,
          description: "Next, add a password rule that says who may use it.",
        });
    return saved !== false;
  };

  return (
    <QuickForm
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${editing.name}` : "Add database"}
      submit={editing ? "Save" : "Add database"}
      wide
      start={() => {
        if (!editing) return EMPTY;
        const { kind, name, host, port, database, minutes, ssl, admin } = editing;
        return { kind, name, host, port, database, minutes: String(minutes), ssl, admin, password: "" };
      }}
      fields={fields}
      onSave={save}
    >
      {({ kind }) =>
        !editing && (
          <Note icon="Policy">
            {kind === "mysql"
              ? "Each temporary user can read every table in this database, and change nothing."
              : "Each temporary user can sign in. What they can read is what your database lets everyone (PUBLIC) read."}
          </Note>
        )
      }
    </QuickForm>
  );
}
