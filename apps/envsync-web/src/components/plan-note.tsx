import { extraPages } from "@enterprise-modules";
import { useNavigate } from "@tanstack/react-router";

import { formatNumber } from "@/lib/format";
import { planName } from "@/lib/plans";
import { type PlanLimit, useAccess, usePlanLimit, useShell } from "@/lib/use-shell";

import { Button } from "./ui/button";
import { Note } from "./ui/states";

const WORDS: Record<PlanLimit, [one: string, many: string, also: string]> = {
  projects: ["project", "projects", ""],
  people: ["person", "people", " Invitations that are still waiting count too."],
  apiKeys: ["API key", "API keys", " Keys that are off count too."],
  webhooks: ["webhook", "webhooks", " Webhooks that are off count too."],
};

const PLAN = "/settings/plan";

/** Shows up once the plan has no room for another one. */
export function PlanNote({ of }: { of: PlanLimit }) {
  const { used, max, full } = usePlanLimit(of);
  const { plan } = useShell();
  const can = useAccess();
  const navigate = useNavigate();
  if (!full || max === null) return null;
  const [one, many, also] = WORDS[of];
  const opens = can.billing && extraPages.some((page) => page.to === PLAN);
  return (
    <Note
      icon="Warn"
      tone="warn"
      action={opens && <Button onClick={() => navigate({ to: PLAN as string })}>See your plan</Button>}
    >
      The {planName(plan)} plan covers {formatNumber(max)} {max === 1 ? one : many}, and you have {formatNumber(used)}.{also}
    </Note>
  );
}
