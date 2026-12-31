import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { CreateProject } from "@/components/projects/create-project";
import { FirstSteps } from "@/components/projects/first-steps";
import { HomeSide } from "@/components/projects/home-side";
import { ProjectCards, ProjectTable } from "@/components/projects/project-list";
import { AgentButton } from "@/components/ui/agent-button";
import { Button } from "@/components/ui/button";
import { Page, Search } from "@/components/ui/page";
import { Segments } from "@/components/ui/pick";
import { Empty } from "@/components/ui/states";
import { briefOf, loadLastChanges, loadPeople, loadReminders } from "@/data/projects.functions";
import { accessOf } from "@/lib/access";
import { pageHasFocus, useHotkey } from "@/lib/hotkeys";
import { createProjectPrompt } from "@/lib/prompts";
import { createSearch, useCreateDialog } from "@/lib/search";
import { usePreferences } from "@/lib/use-preferences";
import { useAccess, useShell } from "@/lib/use-shell";

export const Route = createFileRoute("/_app/projects/")({
  staticData: { title: "Projects" },
  validateSearch: createSearch,
  loader: async ({ parentMatchPromise }) => {
    const shell = (await parentMatchPromise).loaderData!;
    const can = accessOf(shell);
    const projects = shell.projects.map(briefOf);
    if (!can.view || !projects.length) {
      return { people: [], changes: Promise.resolve({}), reminders: Promise.resolve([]) };
    }
    return {
      // These read each project's keys and history, so the page doesn't wait for them.
      changes: loadLastChanges({ data: projects }),
      reminders: loadReminders({ data: { projects, tokens: can.keys, certificates: can.certificates } }),
      people: await loadPeople(),
    };
  },
  component: Projects,
});

function Projects() {
  const { projects, org } = useShell();
  const { people, changes, reminders } = Route.useLoaderData();
  const can = useAccess();
  const [preferences, change] = usePreferences();
  const [creating, setCreating] = useCreateDialog(can.projects);
  const [query, setQuery] = useState("");
  useHotkey("c", () => can.projects && setCreating(true), { when: pageHasFocus });

  const words = query.trim().toLowerCase();
  const found = projects
    .filter((project) => `${project.name} ${project.description}`.toLowerCase().includes(words))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const create = () => setCreating(true);
  return (
    <Page
      title="Projects"
      count={projects.length}
      allowed={can.view}
      needs="Your role doesn't include projects."
      actions={
        can.projects && (
          <Button look="main" icon="Plus" keys="c" onClick={create}>
            Create project
          </Button>
        )
      }
    >
      <div className="home" data-first={projects.length ? undefined : ""}>
        <div className="home-main">
          {!projects.length && (
            <Empty
              sketch="cards"
              title="Create your first project"
              action={
                can.projects && (
                  <>
                    <Button look="main" icon="Plus" onClick={create}>
                      Create project
                    </Button>
                    <AgentButton prompt={createProjectPrompt(org.name)}>Set up with your agent</AgentButton>
                  </>
                )
              }
            >
              A project holds the secrets and settings of one app or service, with a separate set for
              development, staging and production.
              {!can.projects && " An Org Admin creates the first one."}
            </Empty>
          )}
          <FirstSteps onCreate={create} />
          {projects.length > 0 && (
            <div className="home-tools">
              <Search value={query} onChange={setQuery} label="Search projects" />
              <Segments
                label="Layout"
                value={preferences.projects}
                onPick={(layout) => change({ projects: layout })}
                options={[
                  { value: "cards", label: "Cards", icon: "Overview" },
                  { value: "list", label: "List", icon: "List" },
                ]}
              />
            </div>
          )}
          {projects.length > 0 && !found.length && (
            <Empty
              icon="Search"
              title={`No project matches “${query}”`}
              action={<Button onClick={() => setQuery("")}>Clear the search</Button>}
            />
          )}
          {found.length > 0 &&
            (preferences.projects === "list" ? (
              <ProjectTable projects={found} />
            ) : (
              <ProjectCards projects={found} people={people} changes={changes} />
            ))}
        </div>
        {projects.length > 0 && <HomeSide people={people} reminders={reminders} />}
      </div>
      <CreateProject open={creating} onClose={() => setCreating(false)} />
    </Page>
  );
}
