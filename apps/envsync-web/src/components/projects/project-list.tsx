import { Link, useNavigate } from "@tanstack/react-router";
import { Suspense, use } from "react";

import { Avatar, EnvMark, Status, Time } from "@/components/ui/marks";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Menu } from "@/components/ui/menu";
import { LetterMark } from "@/components/ui/page";
import type { Colleague } from "@/data/projects.functions";
import type { Project } from "@/data/session.functions";
import { count, formatNumber, timeAgo } from "@/lib/format";
import { projectPath } from "@/lib/nav";
import { useAccess, useShell } from "@/lib/use-shell";
import type { LastChange } from "@/server/keys.server";

const keyCount = (project: Project) => project.variableCount + project.secretCount;

function useWaiting() {
  const { requests } = useShell();
  return (project: Project) =>
    requests.filter((request) => request.projectId === project.id && request.status === "pending").length;
}

function More({ project }: { project: Project }) {
  const can = useAccess();
  const navigate = useNavigate();
  const go = (page?: string) => () => void navigate({ to: projectPath(project.id, page) });
  return (
    <Menu
      label={`More for ${project.name}`}
      acts={[
        { label: "Open", icon: "Forward", run: go() },
        project.secrets && { label: "Secrets", icon: "Secret", run: go("secrets") },
        { label: "Variables", icon: "Variable", run: go("variables") },
        can.edit && { label: "Settings", icon: "Settings", line: true, run: go("settings") },
      ]}
    />
  );
}

export function ProjectTable({ projects }: { projects: Project[] }) {
  const navigate = useNavigate();
  const waiting = useWaiting();
  const columns: GridColumn<Project>[] = [
    {
      id: "name",
      label: "Name",
      width: "minmax(180px, 1.6fr)",
      phone: "title",
      sort: (a, b) => a.name.localeCompare(b.name),
      cell: (project) => (
        <>
          <LetterMark name={project.name} />
          <span className="two">
            <span title={project.name}>{project.name}</span>
            <small title={project.description}>{project.description}</small>
          </span>
        </>
      ),
    },
    {
      id: "keys",
      label: "Keys",
      width: "56px",
      align: "end",
      sort: (a, b) => keyCount(b) - keyCount(a),
      cell: (project) => <span className="num">{formatNumber(keyCount(project))}</span>,
    },
    {
      id: "waiting",
      label: "Waiting",
      width: "64px",
      align: "end",
      cell: (project) => waiting(project) || <span className="dim">None</span>,
    },
    {
      id: "updated",
      label: "Updated",
      width: "100px",
      phone: "meta",
      sort: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
      cell: (project) => (
        <span className="dim">
          <Time at={project.updatedAt} />
        </span>
      ),
    },
    {
      id: "acts",
      label: "",
      width: "34px",
      align: "end",
      phone: "side",
      cell: (project) => <More project={project} />,
    },
  ];
  return (
    <div className="lines table">
      <Grid
        label="Projects"
        rows={projects}
        id={(project) => project.id}
        nameOf={(project) => project.name}
        columns={columns}
        onOpen={(project) => navigate({ to: projectPath(project.id) })}
      />
    </div>
  );
}

type CardsProps = {
  projects: Project[];
  people: Colleague[];
  changes: Promise<Record<string, LastChange | null>>;
};

export function ProjectCards({ projects, people, changes }: CardsProps) {
  const can = useAccess();
  const waiting = useWaiting();
  const navigate = useNavigate();
  return (
    <ul className="project-cards">
      {projects.map((project) => (
        <li key={project.id} className="project-card">
          <header>
            <LetterMark name={project.name} big />
            <div className="two">
              <h2>
                <Link to={projectPath(project.id)} title={project.name}>
                  {project.name}
                </Link>
              </h2>
              <p title={project.description}>{project.description}</p>
            </div>
            <More project={project} />
          </header>
          <div className="project-last">
            <Suspense fallback={<LastPending />}>
              <Last project={project} people={people} changes={changes} />
            </Suspense>
          </div>
          <footer>
            <span className="marks">
              {project.environments.slice(0, 5).map((env) => (
                <span key={env.id} title={`${env.name}${env.isProtected ? ", protected" : ""}`}>
                  <EnvMark color={env.color} closed={env.isProtected} />
                </span>
              ))}
              <span className="dim">{count(project.environments.length, "environment")}</span>
            </span>
            {waiting(project) > 0 && can.requests ? (
              <button
                type="button"
                className="project-waiting"
                onClick={() => navigate({ to: projectPath(project.id, "approvals") })}
              >
                <Status status="pending" />
                {waiting(project)} waiting
              </button>
            ) : (
              <small className="num">{count(keyCount(project), "key")}</small>
            )}
          </footer>
        </li>
      ))}
    </ul>
  );
}

const LastPending = () => (
  <span className="project-last-pending" role="status" aria-label="Loading the last change">
    <i />
    <i />
  </span>
);

function Last({ project, people, changes }: Omit<CardsProps, "projects"> & { project: Project }) {
  const last = use(changes)[project.id];
  if (!last) return <p className="dim">{keyCount(project) ? "No saves to show" : "No keys yet"}</p>;
  const by = people.find((person) => person.id === last.by);
  return (
    <>
      <p className="cut" title={last.message}>
        {last.message}
      </p>
      <small>
        <Avatar name={by?.name} picture={by?.picture} size="small" />
        <span className="cut" suppressHydrationWarning>
          {by?.name ?? "Someone who left"} in {last.environment}, {timeAgo(last.at)}
        </span>
      </small>
    </>
  );
}
