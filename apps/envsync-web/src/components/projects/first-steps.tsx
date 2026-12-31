import { useNavigate } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";
import { Status } from "@/components/ui/marks";
import { Section } from "@/components/ui/states";
import { projectPath } from "@/lib/nav";
import { usePreferences } from "@/lib/use-preferences";
import { useAccess, useShell } from "@/lib/use-shell";

/** The checklist of first steps, until each is done or someone hides it. */
export function FirstSteps({ onCreate }: { onCreate: () => void }) {
  const { projects, usage } = useShell();
  const can = useAccess();
  const [{ welcome }, change] = usePreferences();
  const navigate = useNavigate();
  const [project] = projects;
  const steps = [
    { name: "Create a project", done: !!project, act: onCreate },
    {
      name: "Add variables",
      done: projects.some((one) => one.variableCount + one.secretCount > 0),
      blocked: !project,
      act: () =>
        project &&
        navigate({ to: projectPath(project.id, "variables"), search: { create: true } as never }),
    },
    {
      name: "Invite your team",
      done: (usage.members ?? 0) + (usage.pending_invites ?? 0) > 1,
      act: () => navigate({ to: "/settings/users", search: { create: true } }),
    },
    {
      name: "Generate an API key",
      done: (usage.api_keys ?? 0) > 0,
      act: () => navigate({ to: "/settings/api-keys", search: { create: true } }),
    },
  ];
  const next = steps.find((step) => !step.done);
  if (!next || !welcome || !can.admin) return null;
  return (
    <Section
      title={project ? "Set up EnvSync" : "Then"}
      note={project && `${steps.filter((step) => step.done).length} of ${steps.length} done`}
      actions={
        <Button look="ghost" onClick={() => change({ welcome: false })}>
          Hide
        </Button>
      }
    >
      <div className="lines">
        {steps.slice(project ? 0 : 1).map((step) => (
          <div key={step.name} className="step" data-done={step.done || undefined}>
            <Status status={step.done ? "approved" : "cancelled"} />
            <span className="grow">{step.name}</span>
            {!step.done && (
              <Button
                look={project && step === next ? "main" : "line"}
                disabled={step.blocked}
                onClick={() => void step.act()}
                aria-label={`Start: ${step.name}`}
              >
                Start
              </Button>
            )}
          </div>
        ))}
      </div>
    </Section>
  );
}
