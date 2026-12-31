import type { Project } from "@shell/data/session.functions";

import type { Rule, RuleAction } from "../common/password-rules";
import type { Rotation } from "../rotation/rotations";
import type { Database } from "./databases";

export const ruleActions = {
  issue: { label: "Get a password", hint: "Ask for a new temporary password" },
  use: {
    label: "Look up a password",
    hint: "See when it was handed out and when it stops, never the password",
  },
  revoke: { label: "End a password", hint: "Stop one before its time is up" },
  rotate: { label: "Rotate a secret", hint: "Start a rotation by hand. The schedule needs no rule" },
} satisfies Partial<Record<RuleAction, { label: string; hint: string }>>;

/** Rules about saved sign-ins for agents share the same list, but can't be made here. */
export const isOurs = ({ action }: Rule) => action in ruleActions;
export const actionName = (action: RuleAction) =>
  action === "inject" ? "Use a saved sign-in" : ruleActions[action].label;

export function placeOf({ projectId, env }: Rotation, projects: readonly Project[]) {
  const project = projects.find(({ id }) => id === projectId);
  const environment = project?.environments.find(({ id }) => id === env);
  return [project?.name, environment?.name].filter(Boolean).join(", ");
}

type Known = { databases: readonly Database[]; rotations: readonly Rotation[]; projects: readonly Project[] };

/** What a rule is about. The thing may have been deleted while its rule stayed. */
export function targetOf({ action, target }: Rule, { databases, rotations, projects }: Known) {
  if (action === "rotate") {
    const rotation = rotations.find(({ id }) => id === target);
    return rotation
      ? { name: rotation.key, code: true, place: placeOf(rotation, projects) }
      : { name: "No longer rotates", code: false, place: "" };
  }
  if (action === "inject") return { name: "A sign-in saved for agents", code: false, place: "" };
  const name = databases.find(({ id }) => id === target)?.name ?? "A deleted database";
  return { name, code: false, place: "" };
}
