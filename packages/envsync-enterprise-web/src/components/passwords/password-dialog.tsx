import { useState } from "react";

import { IconButton } from "@shell/components/ui/button";
import { FormDialog } from "@shell/components/ui/dialog";
import { Field } from "@shell/components/ui/fields";
import { QuickForm, required } from "@shell/components/ui/quick-form";
import type { Project } from "@shell/data/session.functions";
import { copy } from "@shell/lib/copy";
import { useAct } from "@shell/lib/use-shell";

import { getPassword } from "../../data/temporary-passwords.functions";
import { type Database, lengthOptions } from "./databases";

type Made = { user: string; password: string; database: Database };

type PasswordDialogProps = { project: Project; database: Database | null; onClose: () => void };

/** Asks for a temporary password and shows it, once. */
export function PasswordDialog({ project, database, onClose }: PasswordDialogProps) {
  const act = useAct();
  const [made, setMade] = useState<Made | null>(null);
  const lengths = lengthOptions(database ?? { minutes: 60 });

  const ask = async ({ env, minutes }: { env: string; minutes: string }) => {
    if (!database) return;
    const { id, name } = database;
    const answer = await act(
      () => getPassword({ data: { databaseId: id, projectId: project.id, env, name, minutes: Number(minutes) } }),
      { failed: "No password was made" },
    );
    if (!answer) return false;
    setMade({ ...answer, database });
  };

  const lines: [label: string, value: string][] = made
    ? [
        ["User", made.user],
        ["Password", made.password],
        ["Address", `${made.database.kind}://${made.user}@${made.database.host}:${made.database.port}/${made.database.database}`],
      ]
    : [];

  return (
    <>
      <QuickForm
        open={database !== null}
        onClose={onClose}
        title={`A password for ${database?.name ?? ""}`}
        submit="Get it"
        start={() => ({
          env: (project.environments.find((env) => env.isDefault) ?? project.environments[0])?.id ?? "",
          minutes: lengths[0]?.value ?? "15",
        })}
        fields={[
          {
            id: "env",
            label: "Environment",
            as: "pick",
            options: project.environments.map(({ id, name, color, isProtected }) => ({
              value: id,
              label: name,
              color,
              protected: isProtected,
            })),
            hint: "What you need it for. It's written in the activity log.",
            check: required("env", "Pick an environment."),
          },
          {
            id: "minutes",
            label: "For how long",
            as: "pick",
            options: lengths,
            hint: "It stops by itself, after an hour at most. You can end it sooner.",
          },
        ]}
        onSave={ask}
      />
      <FormDialog
        open={made !== null}
        onClose={() => setMade(null)}
        title="Your temporary password"
        note="It is shown once. Copy it before you close this."
      >
        {lines.map(([label, value]) => (
          <Field key={label} label={label}>
            <span className="value-box">
              <code className={label === "Password" ? "hdx-mask" : undefined}>{value}</code>
              <IconButton icon="Copy" label={`Copy the ${label.toLowerCase()}`} onClick={() => void copy(value, label)} />
            </span>
          </Field>
        ))}
      </FormDialog>
    </>
  );
}
