import { useNavigate } from "@tanstack/react-router";

import type { Question } from "@shell/components/ui/dialog";
import { useAccess } from "@shell/lib/use-shell";

export type RuleAction = "issue" | "use" | "revoke" | "rotate" | "inject";
export type Rule = { id: string; who: string; action: RuleAction; target: string; allow: boolean };

/** Nothing is allowed without a rule, and one refusal outweighs every other rule. */
export function isAllowed(rules: readonly Rule[], who: string, action: RuleAction, target: string) {
  const own = rules.filter((rule) => rule.who === who && rule.action === action && rule.target === target);
  return own.length > 0 && own.every((rule) => rule.allow);
}

/** What to say when no rule lets someone do a thing. */
export function useNoRule() {
  const can = useAccess();
  const navigate = useNavigate();
  return (what: string, extra = ""): Question => ({
    title: `No rule lets you ${what}`,
    body: ["Nothing is allowed until a password rule allows it.", extra, !can.admin && "Ask an Org Admin to add one."]
      .filter(Boolean)
      .join(" "),
    action: can.admin ? "Open Password Rules" : "OK",
    calm: true,
    run: () => {
      if (can.admin) void navigate({ to: "/settings/password-rules" });
    },
  });
}
