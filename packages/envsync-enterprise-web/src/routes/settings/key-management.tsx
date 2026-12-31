import { createFileRoute } from "@tanstack/react-router";

import { Button } from "@shell/components/ui/button";
import { useAsk } from "@shell/components/ui/dialog";
import { Icon } from "@shell/components/ui/icon";
import { Person, Time } from "@shell/components/ui/marks";
import { Page } from "@shell/components/ui/page";
import { Column, Section } from "@shell/components/ui/states";
import { accessOf } from "@shell/lib/access";
import { useAccess, useAct, useShell } from "@shell/lib/use-shell";

import { KeyCard } from "../../components/keys/key-card";
import { keyOwner } from "../../components/keys/key-setup";
import { goBack, type Keys, loadKeys } from "../../data/key-management.functions";

export const Route = createFileRoute("/_app/settings/key-management")({
  staticData: { title: "Key Management" },
  loader: async ({ parentMatchPromise }) => {
    const shell = (await parentMatchPromise).loaderData!;
    const can = accessOf(shell);
    return can.admin && can.has("kms") ? loadKeys({ data: shell.org.id }) : null;
  },
  component: KeyManagement,
});

function KeyManagement() {
  const can = useAccess();
  const keys = Route.useLoaderData();
  const act = useAct();
  const [ask, question] = useAsk();

  const askToGoBack = ({ edit, revision, to, signIn }: NonNullable<Keys["history"][number]["back"]>) =>
    ask({
      title: "Go back to how it was before this?",
      body: signIn
        ? "EnvSync uses the sign-in it had before. The key stays the same."
        : `The key goes back to: ${keyOwner(to)}. Your projects stay locked as they are now.`,
      action: "Go back",
      calm: true,
      run: () => act(() => goBack({ data: { edit, revision } }), { done: "The earlier setup is back" }),
    });

  return (
    <Page
      title="Key Management"
      allowed={can.admin && !!keys}
      needs={
        can.has("kms")
          ? "Encryption settings are for Org Admins."
          : "Key management isn't part of your organization's plan."
      }
    >
      {keys && (
        <Column>
          <Section
            title="Organization key"
            note="It locks the key of each project, and those lock your values."
          >
            <KeyCard keys={keys} ask={ask} />
          </Section>
          {keys.projects.length > 0 && <ProjectKeys projects={keys.projects} />}
          {keys.history.length > 0 && (
            <Section title="What changed">
              <div className="lines">
                {keys.history.map(({ id, text, at, by, back }) => (
                  <div key={id}>
                    <span className="grow">
                      <span>{text}</span>
                      <small>
                        <Time at={at} />
                      </small>
                    </span>
                    <Person user={by} />
                    {back && (
                      <Button
                        look="ghost"
                        icon="Rollback"
                        aria-label={`Go back to before: ${text}`}
                        onClick={() => askToGoBack(back)}
                      >
                        Go back
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </Section>
          )}
        </Column>
      )}
      {question}
    </Page>
  );
}

function ProjectKeys({ projects }: Pick<Keys, "projects">) {
  const shell = useShell();
  const describe = ({ id, version }: Keys["projects"][number]) => {
    const project = shell.projects.find((one) => one.id === id);
    if (project?.secrets && !project.managed) return "A key only you hold. EnvSync can't read its secrets.";
    if (version === null) return "Made when the first value is saved";
    return `Version ${version}, locked with the organization key`;
  };
  return (
    <Section title="Project keys" note="Each project has its own.">
      <div className="lines">
        {projects.map((project) => (
          <div key={project.id}>
            <Icon name="Key" />
            <span className="grow">
              <span className="cut">{project.name}</span>
              <small>{describe(project)}</small>
            </span>
          </div>
        ))}
      </div>
    </Section>
  );
}
