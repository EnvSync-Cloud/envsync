import { type FormField, isHttps, QuickForm } from "@shell/components/ui/quick-form";
import { useAct } from "@shell/lib/use-shell";

import {
  addKeylessSource,
  type KeylessSource,
  updateKeylessSource,
} from "../../data/keyless-sign-in.functions";
import {
  audienceProblem,
  defaultsFor,
  issuerProblem,
  linesOf,
  sameIssuer,
  sourceLabel,
  sources,
  subjectsProblem,
} from "./oidc";

type Form = { type: string; issuer: string; audience: string; subjects: string };

function fieldsFor(editing: KeylessSource | null, existing: KeylessSource[]): FormField<Form>[] {
  const checkIssuer = ({ issuer }: Form) => {
    if (!isHttps(issuer)) return "Use a full address that starts with https://";
    const taken = existing.find((source) => sameIssuer(source.issuer, issuer));
    if (!taken) return issuerProblem(issuer);
    return `${sourceLabel(taken.type)} already uses this issuer. Add the subject there instead.`;
  };
  return [
    {
      id: "type",
      label: "Where it runs",
      as: "pick",
      show: () => !editing,
      options: sources,
      then: defaultsFor,
    },
    {
      id: "subjects",
      label: "Who gets in",
      as: "area",
      hint: "One subject on each line. A * stands for anything. Put your own names in place of the capital letters.",
      check: (form) => subjectsProblem(form.subjects),
    },
    {
      id: "issuer",
      label: "Who vouches for it",
      as: "code",
      half: true,
      show: () => !editing,
      hint: ({ type }) =>
        type === "kubernetes" ? "Your cluster's own issuer address." : "Also called issuer.",
      check: checkIssuer,
    },
    {
      id: "audience",
      label: "Meant for",
      as: "code",
      half: true,
      hint: "Also called audience.",
      check: (form) => audienceProblem(form.audience),
    },
  ];
}

type Props = {
  open: boolean;
  editing: KeylessSource | null;
  existing: KeylessSource[];
  onClose: () => void;
};

export function SourceForm({ open, editing, existing, onClose }: Props) {
  const act = useAct();
  const start = (): Form =>
    editing
      ? { ...editing, subjects: editing.subjects.join("\n") }
      : { type: "github_actions", ...defaultsFor("github_actions") };
  const save = (form: Form) => {
    const change = { audience: form.audience.trim(), subjects: linesOf(form.subjects) };
    if (editing) {
      return act(() => updateKeylessSource({ data: { id: editing.id, ...change } }), { done: "Saved" });
    }
    return act(
      () => addKeylessSource({ data: { type: form.type, issuer: form.issuer.trim(), ...change } }),
      {
        done: `${sourceLabel(form.type)} is added`,
        description: "Its jobs can sign in without a key. That can take up to 5 minutes to start.",
      },
    );
  };
  return (
    <QuickForm
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${sourceLabel(editing.type)}` : "Add source"}
      note={
        editing
          ? `${editing.issuer}. To change where it runs, delete it and add it again.`
          : "If another organization on EnvSync already uses the same issuer, sign-in stops for both until one of you turns it off."
      }
      submit={editing ? "Save" : "Add source"}
      wide
      start={start}
      fields={fieldsFor(editing, existing)}
      onSave={save}
    />
  );
}
