import { extraPages } from "@enterprise-modules";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { PlanNote } from "@/components/plan-note";
import { Button, IconButton } from "@/components/ui/button";
import { Choice } from "@/components/ui/check";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextArea, TextField } from "@/components/ui/fields";
import { EnvMark } from "@/components/ui/marks";
import { useForm } from "@/components/ui/quick-form";
import { toast } from "@/components/ui/toast";
import { createProject } from "@/data/projects.functions";
import type { Environment } from "@/data/session.functions";
import { freeColor } from "@/lib/colors";
import { formatNumber } from "@/lib/format";
import {
  descriptionProblem,
  environmentNameProblem,
  PROJECT_DESCRIPTION,
  PROJECT_NAME,
  projectNameProblem,
  PUBLIC_KEY,
} from "@/lib/names";
import { useAccess, useAct, usePlanLimit, useShell } from "@/lib/use-shell";
import { track } from "@/telemetry/track";

type NewEnvironment = Omit<Environment, "id">;

/** The API makes this one with every project. */
const DEVELOPMENT: NewEnvironment = {
  name: "Development",
  color: "#22c55e",
  isDefault: true,
  isProtected: false,
};
const make = (name: string, color: string, isProtected = false): NewEnvironment => ({
  name,
  color,
  isDefault: false,
  isProtected,
});
const STARTERS = [
  make("Staging", "#eab308"),
  make("Production", "#ec4899", true),
  make("Testing", "#06b6d4"),
];

const start = () => ({
  name: "",
  description: "",
  secrets: true,
  publicKey: "",
  environments: STARTERS.slice(0, 2),
});

export function CreateProject({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { projects } = useShell();
  const can = useAccess();
  const act = useAct();
  const navigate = useNavigate();
  const { full } = usePlanLimit("projects");
  const { form, set, tried, setTried } = useForm(open, start);
  const { name, description, secrets, environments } = form;

  const ownKey = can.planned("byok_secrets");
  const publicKey = secrets && ownKey ? form.publicKey.trim() : "";
  const nameProblem = projectNameProblem(name, projects);
  const aboutProblem = descriptionProblem(description);
  const keyProblem =
    publicKey.length > PUBLIC_KEY && `Public keys stop at ${formatNumber(PUBLIC_KEY)} characters.`;

  const save = async () => {
    setTried(true);
    if (nameProblem || aboutProblem || keyProblem) return false;
    track("app_create_started", { enable_secrets: secrets });
    const made = await act(() => createProject({ data: { ...form, publicKey } }), {
      failed: "The project wasn't created",
    });
    if (!made) return false;
    toast.success(`${name.trim()} created`);
    if (made.failed.length) {
      toast.error(`${made.failed.join(", ")} couldn't be added`, {
        description: "Add it again from Environments.",
      });
    }
    await navigate({ to: "/projects/$projectId", params: { projectId: made.id } });
    return true;
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Create project"
      submit="Create project"
      blocked={full}
      onSubmit={save}
    >
      <PlanNote of="projects" />
      <TextField
        label="Name"
        autoFocus
        value={name}
        placeholder="storefront"
        onChange={(next) => set({ name: next })}
        aside={`${name.length} of ${PROJECT_NAME}`}
        error={(tried || name.trim().length > 1) && nameProblem}
      />
      <TextArea
        label="Description"
        rows={2}
        value={description}
        placeholder="What it is, so others can find it"
        onChange={(next) => set({ description: next })}
        aside={`${description.length} of ${PROJECT_DESCRIPTION}`}
        error={(tried || description.length > PROJECT_DESCRIPTION) && aboutProblem}
      />
      <Choice
        as="switch"
        checked={secrets}
        onChange={(next) => set({ secrets: next })}
        label="Secrets"
        hint="Encrypted values next to the plain variables. You can't change this later."
      />
      {secrets && (
        <TextArea
          label="Public key"
          mono
          rows={3}
          value={form.publicKey}
          disabled={!ownKey}
          placeholder="-----BEGIN PUBLIC KEY-----"
          onChange={(next) => set({ publicKey: next })}
          aside={
            form.publicKey
              ? `${formatNumber(form.publicKey.length)} of ${formatNumber(PUBLIC_KEY)}`
              : "Optional"
          }
          error={keyProblem}
          hint={keyHint(ownKey, !!publicKey)}
        />
      )}
      <Environments list={environments} onChange={(next) => set({ environments: next })} />
    </FormDialog>
  );
}

function keyHint(allowed: boolean, filled: boolean) {
  if (!allowed) {
    const plans = extraPages.length ? "Holding the key yourself needs the Plus+ or Enterprise plan. " : "";
    return `${plans}EnvSync holds it for this project.`;
  }
  return filled
    ? "Only you can open the secrets. EnvSync can't show or export them here, and if you lose the private key they are gone. This can't be changed later."
    : "Leave it empty and EnvSync holds the key. Paste one, and only you can open the secrets. Run envsync gen-pem to make a pair.";
}

type EnvironmentsProps = { list: NewEnvironment[]; onChange: (list: NewEnvironment[]) => void };

function Environments({ list, onChange }: EnvironmentsProps) {
  const [next, setNext] = useState("");
  const all = [DEVELOPMENT, ...list];
  const blocked = !!environmentNameProblem(next, all);
  const add = (environment: NewEnvironment) => {
    if (environmentNameProblem(environment.name, all)) return;
    onChange([...list, environment]);
    setNext("");
  };
  const addTyped = () => add(make(next.trim(), freeColor(all)));
  return (
    <Field label="Environments" hint="Development is always included. You can add more later.">
      <ul className="env-list">
        {all.map((env) => (
          <li key={env.name}>
            <EnvMark color={env.color} closed={env.isProtected} />
            <span>{env.name}</span>
            {env.isDefault ? (
              <small>Default</small>
            ) : (
              <>
                <Button
                  look="ghost"
                  aria-pressed={env.isProtected}
                  onClick={() =>
                    onChange(
                      list.map((one) => (one === env ? { ...one, isProtected: !one.isProtected } : one)),
                    )
                  }
                >
                  {env.isProtected ? "Protected" : "Not protected"}
                </Button>
                <IconButton
                  icon="Close"
                  label={`Remove ${env.name}`}
                  onClick={() => onChange(list.filter((one) => one !== env))}
                />
              </>
            )}
          </li>
        ))}
        <li>
          <input
            className="input"
            aria-label="New environment name"
            placeholder="Add another"
            value={next}
            onChange={(event) => setNext(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.metaKey || event.ctrlKey) return;
              event.preventDefault();
              addTyped();
            }}
          />
          <Button disabled={blocked} onClick={addTyped}>
            Add
          </Button>
        </li>
      </ul>
      <div className="starters">
        {STARTERS.filter((starter) => !list.some((env) => env.name === starter.name)).map((starter) => (
          <Button key={starter.name} look="ghost" icon="Plus" onClick={() => add(starter)}>
            {starter.name}
          </Button>
        ))}
      </div>
    </Field>
  );
}
