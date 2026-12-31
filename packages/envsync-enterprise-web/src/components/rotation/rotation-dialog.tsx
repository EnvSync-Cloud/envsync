import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@shell/components/ui/button";
import { type FormField, QuickForm, required } from "@shell/components/ui/quick-form";
import { Note } from "@shell/components/ui/states";
import type { Project } from "@shell/data/session.functions";
import { useLoaded } from "@shell/lib/use-loaded";
import { useAccess, useAct } from "@shell/lib/use-shell";

import { createRotation, loadSecretNames, updateRotation } from "../../data/rotation.functions";
import {
  type Engine,
  engines,
  MONTHLY,
  overlapOptions,
  ports,
  type Rotation,
  scheduleOptions,
} from "./rotations";

const EMPTY = {
  projectId: "",
  env: "",
  key: "",
  engine: "postgres",
  host: "",
  port: "5432",
  database: "",
  user: "",
  password: "",
  source: "admin",
  iam: "",
  region: "",
  accessId: "",
  accessKey: "",
  schedule: MONTHLY,
  overlap: "60",
};
type Form = typeof EMPTY;

type RotationDialogProps = {
  open: boolean;
  onClose: () => void;
  /** The projects to pick from. With one there is nothing to pick. */
  projects: Project[];
  rotations: Rotation[];
  /** Null when they can't be read. */
  hosts: string[] | null;
  editing: Rotation | null;
};

const openEnv = (project?: Project) => project?.environments.filter((env) => !env.isProtected).at(-1)?.id ?? "";
const isAws = (form: Form) => form.engine === "aws-iam";
const isDatabase = (form: Form) => !isAws(form);

export function RotationDialog({ open, onClose, projects, rotations, hosts, editing }: RotationDialogProps) {
  const can = useAccess();
  const act = useAct();
  const navigate = useNavigate();
  const projectOf = (id: string) => projects.find((project) => project.id === id);
  const closedEnv = ({ projectId, env }: Form) =>
    projectOf(projectId)?.environments.find((one) => one.id === env && one.isProtected);
  const isAllowedHost = (host: string) => !hosts || hosts.includes(host.toLowerCase());

  const [first] = projects;
  const start = { projectId: first?.id ?? "", env: openEnv(first) };
  const [place, setPlace] = useState(start);
  const names = useLoaded(open && !editing && place.env ? place.env : null, null, () =>
    loadSecretNames({ data: place }),
  );
  const close = () => {
    setPlace(start);
    onClose();
  };

  const schedule: FormField<Form>[] = [
    { id: "schedule", label: "How often", as: "pick", half: true, options: scheduleOptions(editing?.schedule) },
    {
      id: "overlap",
      label: "Old value keeps working for",
      as: "pick",
      half: true,
      options: overlapOptions(editing?.overlap),
    },
  ];
  const source: FormField<Form>[] = [
    {
      id: "projectId",
      label: "Project",
      as: "pick",
      show: () => projects.length > 1,
      options: projects.map(({ id, name }) => ({ value: id, label: name })),
      then: (projectId) => {
        const env = openEnv(projectOf(projectId));
        setPlace({ projectId, env });
        return { env, key: "" };
      },
      check: required("projectId", "Pick a project."),
    },
    {
      id: "env",
      label: "Environment",
      as: "pick",
      half: true,
      options: ({ projectId }) =>
        projectOf(projectId)?.environments.map(({ id, name, color, isProtected }) => ({
          value: id,
          label: name,
          color,
          protected: isProtected,
        })) ?? [],
      then: (env, { projectId }) => {
        setPlace({ projectId, env });
        return { key: "" };
      },
      check: (form) => {
        const closed = closedEnv(form);
        if (closed) return `${closed.name} is protected. Every change there waits for approval, so rotation can't write to it.`;
        return !form.env && "Pick an environment.";
      },
    },
    {
      id: "key",
      label: "Secret",
      as: "pick",
      half: true,
      options: names.data?.map((name) => ({ value: name, label: name })) ?? [],
      hint: names.problem,
      check: ({ projectId, env, key }) => {
        if (!key) return "Pick a secret.";
        return (
          rotations.some((one) => one.projectId === projectId && one.env === env && one.key === key) &&
          "That one already rotates."
        );
      },
    },
    {
      id: "engine",
      label: "What it opens",
      as: "pick",
      options: engines,
      hint: (form) =>
        isAws(form)
          ? "The secret will hold the new key ID and key together, as JSON."
          : "The secret will hold the whole address, with the new user and password in it.",
      then: (engine) => ({ port: ports[engine as Engine] ?? "" }),
    },
    {
      id: "host",
      label: "Host",
      as: "code",
      half: true,
      show: isDatabase,
      placeholder: "db.company.internal",
      check: ({ host }) => {
        if (!host.trim()) return "Where does the database run?";
        return /[:/\s]/.test(host.trim()) && "Only the name, without https:// or a port.";
      },
    },
    {
      id: "port",
      label: "Port",
      as: "number",
      half: true,
      show: isDatabase,
      check: ({ port }) => (!Number(port) || Number(port) > 65535) && "Use a number up to 65535.",
    },
    {
      id: "database",
      label: "Database",
      as: "code",
      show: isDatabase,
      placeholder: "shop",
      check: required("database", "Name the database."),
    },
    {
      id: "user",
      label: "Admin user",
      as: "code",
      half: true,
      show: isDatabase,
      placeholder: "admin",
      check: required("user", "Name the user."),
    },
    {
      id: "password",
      label: "Admin password",
      as: "secret",
      half: true,
      show: isDatabase,
      check: required("password", "Type its password."),
    },
    {
      id: "source",
      label: "Sign-in database",
      as: "code",
      show: ({ engine }) => engine === "mongodb",
      hint: "Where MongoDB keeps the admin user. Usually admin.",
    },
    {
      id: "iam",
      label: "IAM user",
      as: "code",
      half: true,
      show: isAws,
      placeholder: "uploads",
      check: required("iam", "Name the user whose key changes."),
    },
    {
      id: "region",
      label: "Region",
      as: "code",
      half: true,
      show: isAws,
      placeholder: "ap-south-1",
      check: required("region", "Which region is it in?"),
    },
    {
      id: "accessId",
      label: "Access key ID",
      as: "code",
      half: true,
      show: isAws,
      check: required("accessId", "Paste the ID."),
    },
    {
      id: "accessKey",
      label: "Secret access key",
      as: "secret",
      half: true,
      show: isAws,
      check: required("accessKey", "Paste the key."),
    },
  ];

  const save = async (form: Form) => {
    const plan = { schedule: form.schedule, overlap: Number(form.overlap) };
    const saved = editing
      ? await act(() => updateRotation({ data: { id: editing.id, ...plan } }), {
          done: "Saved",
          description:
            editing.schedule === plan.schedule ? undefined : "The new schedule starts after the next rotation.",
        })
      : await act(
          () =>
            createRotation({
              data: {
                ...plan,
                projectId: form.projectId,
                env: form.env,
                key: form.key,
                from: { ...form, engine: form.engine as Engine },
              },
            }),
          {
            done: `${form.key} rotates by itself now`,
            description: "To rotate it by hand too, add a password rule for it.",
          },
        );
    return saved !== false;
  };

  return (
    <QuickForm
      open={open}
      onClose={close}
      title={editing ? `Rotation for ${editing.key}` : "Rotate a secret"}
      submit={editing ? "Save" : "Start rotating"}
      wide
      start={() =>
        editing
          ? { ...EMPTY, schedule: editing.schedule, overlap: String(editing.overlap) }
          : { ...EMPTY, ...start }
      }
      fields={editing ? schedule : [...source, ...schedule]}
      onSave={save}
    >
      {(form) => {
        if (editing) return null;
        if (closedEnv(form)) {
          return (
            <Note icon="Warn" tone="warn">
              Rotation doesn't work on a protected environment. Pick one that isn't protected.
            </Note>
          );
        }
        if (isAws(form)) return null;
        const host = form.host.trim();
        if (!host) {
          return <Note icon="Policy">EnvSync only reaches databases whose host is on Allowed Hosts.</Note>;
        }
        if (isAllowedHost(host)) return null;
        return (
          <Note
            icon="Warn"
            tone="warn"
            action={
              can.admin && (
                <Button
                  onClick={() => {
                    close();
                    void navigate({ to: "/settings/allowed-hosts" });
                  }}
                >
                  Open Allowed Hosts
                </Button>
              )
            }
          >
            {host} is not on Allowed Hosts.{" "}
            {can.admin
              ? "Add it there first, or every rotation will fail."
              : "Ask an admin to add it, or every rotation will fail."}
          </Note>
        );
      }}
    </QuickForm>
  );
}
