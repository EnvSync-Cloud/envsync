import type { Option } from "@shell/components/ui/pick";
import { type FormField, QuickForm, required } from "@shell/components/ui/quick-form";
import type { Colleague } from "@shell/data/projects.functions";
import { useAct } from "@shell/lib/use-shell";

import { saveRule } from "../../data/password-rules.functions";
import type { Rule, RuleAction } from "../common/password-rules";
import { ruleActions } from "./rules";

type RuleDialogProps = {
  open: boolean;
  onClose: () => void;
  rules: Rule[];
  people: Colleague[];
  databases: Option[];
  rotations: Option[];
  editing: Rule | null;
};

type Form = { who: string; action: string; target: string; answer: string };

export function RuleDialog({ open, onClose, rules, people, databases, rotations, editing }: RuleDialogProps) {
  const act = useAct();
  const targets = (action: string) => (action === "rotate" ? rotations : databases);
  const isTaken = ({ who, action, target }: Form) =>
    rules.some(
      (rule) => rule.id !== editing?.id && rule.who === who && rule.action === action && rule.target === target,
    ) && "There is already a rule for exactly this. Edit that one.";

  const fields: FormField<Form>[] = [
    {
      id: "answer",
      label: "Answer",
      as: "tabs",
      options: [
        { value: "allow", label: "Allow" },
        { value: "refuse", label: "Refuse" },
      ],
    },
    {
      id: "who",
      label: "Who",
      as: "pick",
      placeholder: "Pick a person",
      options: people.map(({ id, name, email }) => ({ value: id, label: name, hint: email })),
      check: required("who", "Pick a person."),
    },
    {
      id: "action",
      label: "May",
      as: "pick",
      options: Object.entries(ruleActions).map(([value, words]) => ({ value, ...words })),
      then: (action) => ({ target: targets(action)[0]?.value ?? "" }),
      hint: ({ action }) => `${ruleActions[action as keyof typeof ruleActions]?.hint}.`,
    },
    {
      id: "target",
      label: "Database",
      as: "pick",
      show: ({ action }) => action !== "rotate",
      options: databases,
      check: (form) => {
        if (!databases.length) return "Add a database on a project's Temporary Passwords page first.";
        return form.target ? isTaken(form) : "Pick a database.";
      },
    },
    {
      id: "target",
      label: "Secret that rotates",
      as: "pick",
      show: ({ action }) => action === "rotate",
      options: rotations,
      check: (form) => {
        if (!rotations.length) return "Set up a rotation on the Rotation page first.";
        return form.target ? isTaken(form) : "Pick a secret.";
      },
    },
  ];

  return (
    <QuickForm
      open={open}
      onClose={onClose}
      title={editing ? "Edit rule" : "Add rule"}
      submit={editing ? "Save" : "Add rule"}
      start={() => ({
        who: editing?.who ?? "",
        action: editing?.action ?? "issue",
        target: editing?.target ?? databases[0]?.value ?? "",
        answer: editing && !editing.allow ? "refuse" : "allow",
      })}
      fields={fields}
      onSave={async ({ who, action, target, answer }) => {
        const rule = { id: editing?.id, who, action: action as RuleAction, target, allow: answer === "allow" };
        return (await act(() => saveRule({ data: rule }), { done: editing ? "Saved" : "Rule added" })) !== false;
      }}
    />
  );
}
