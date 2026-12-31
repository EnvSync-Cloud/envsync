import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Suspense } from "react";

import { EnvCard } from "@/components/overview/env-card";
import { AccessLines, EndingTokens, WaitingRequests } from "@/components/overview/overview-side";
import { RecentChanges } from "@/components/overview/recent-changes";
import { Button } from "@/components/ui/button";
import { LetterMark, Page } from "@/components/ui/page";
import { Empty, Section, Skeleton } from "@/components/ui/states";
import {
  loadAccessSummary,
  loadEndingTokens,
  loadEnvCounts,
  loadRecentChanges,
} from "@/data/overview.functions";
import { briefOf, loadPeople } from "@/data/projects.functions";
import { unlessDpopChallenge } from "@/lib/app-error";
import { count } from "@/lib/format";
import { projectPath } from "@/lib/nav";
import { useAccess, useProject } from "@/lib/use-shell";

export const Route = createFileRoute("/_app/projects/$projectId/")({
  staticData: { title: "Overview" },
  loader: async ({ parentMatchPromise }) => {
    const project = (await parentMatchPromise).loaderData!;
    const data = briefOf(project);
    // Each of these can be closed to someone. The rest of the page still works then.
    const changes = loadRecentChanges({ data }).catch(unlessDpopChallenge([]));
    const tokens = loadEndingTokens({ data: project.id }).catch(unlessDpopChallenge([]));
    const access = loadAccessSummary({ data }).catch(
      unlessDpopChallenge({ people: [] as string[], teams: 0, partial: 0 }),
    );
    const [counts, people] = await Promise.all([loadEnvCounts({ data }), loadPeople()]);
    return { counts, people, changes, tokens, access };
  },
  component: Overview,
});

function Overview() {
  const project = useProject();
  const can = useAccess();
  const navigate = useNavigate();
  const { counts, people, changes, tokens, access } = Route.useLoaderData();
  const { environments } = project;
  const all = Object.values(counts);
  const total = all.reduce((sum, { variables, secrets }) => sum + (variables ?? 0) + (secrets ?? 0), 0);
  const opensSecrets = project.secrets && all.some(({ secrets }) => secrets !== null);
  const main = opensSecrets ? "secrets" : "variables";
  const go = (page: string, search?: object) =>
    void navigate({ to: projectPath(project.id, page), search: search as never });
  const compare = () => go(main, { view: "compare" });

  return (
    <Page
      title="Overview"
      allowed={can.view}
      actions={
        <>
          {can.recovery && (
            <Button icon="Rollback" className="wide-only" onClick={() => go("recovery")}>
              Recovery
            </Button>
          )}
          {can.edit && environments.length > 0 && (
            <Button look="main" icon="Plus" onClick={() => go(main, { create: true })}>
              {opensSecrets ? "Add secret" : "Add variable"}
            </Button>
          )}
        </>
      }
    >
      <div className="column" data-wide="">
        <header className="project-top">
          <LetterMark name={project.name} big />
          <div className="two">
            <h2 title={project.name}>{project.name}</h2>
            <p title={project.description}>{project.description}</p>
          </div>
          <p className="dim project-sum">
            {project.secrets && !project.managed && "Only you hold the key. "}
            {count(total, "key")} in {count(environments.length, "environment")}
          </p>
        </header>
        <Section
          title="Environments"
          actions={
            environments.length > 1 && (
              <Button look="ghost" icon="Compare" onClick={compare}>
                Compare
              </Button>
            )
          }
        >
          {environments.length ? (
            <ul className="env-cards">
              {environments.map((env) => (
                <EnvCard
                  key={env.id}
                  env={env}
                  counts={counts[env.id]}
                  changes={changes}
                  people={people}
                  onCompare={compare}
                />
              ))}
            </ul>
          ) : (
            <Empty
              icon="Environment"
              title="This project has no environments yet"
              action={can.projects && <Button onClick={() => go("environments")}>Manage environments</Button>}
            >
              Keys belong to an environment, so add one first.
            </Empty>
          )}
        </Section>
        <div className="project-two">
          <Suspense
            fallback={
              <Section title="Recent changes">
                <Skeleton rows={4} />
              </Section>
            }
          >
            <RecentChanges changes={changes} people={people} empty={!total} main={main} />
          </Suspense>
          <div className="project-side">
            {can.requests && <WaitingRequests people={people} />}
            {can.keys && (
              <Suspense>
                <EndingTokens tokens={tokens} />
              </Suspense>
            )}
            {can.projects && (
              <Suspense
                fallback={
                  <Section title="Access">
                    <Skeleton rows={1} />
                  </Section>
                }
              >
                <AccessLines access={access} people={people} />
              </Suspense>
            )}
          </div>
        </div>
      </div>
    </Page>
  );
}
