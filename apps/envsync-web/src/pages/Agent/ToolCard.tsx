import type { AgentToolCard, AgentToolProject } from "@/pages/Agent/agent-model";

function ProjectLines({ project }: { project: AgentToolProject }) {
  return (
    <div data-testid="agent-tool-project" data-project-id={project.id}>
      <p className="text-sm text-foreground">{project.name}</p>
      <p className="text-xs text-muted-foreground">{project.id}</p>
      {project.environments.length > 0 ? (
        <ul data-testid="agent-tool-environments" className="mt-1 list-disc pl-4 text-xs text-muted-foreground">
          {project.environments.map((name) => (
            <li key={`${project.id}-${name}`}>{name}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Read-only project card. Renders the name, id, and environment names only. */
export function ToolCard({ card }: { card: AgentToolCard }) {
  const projects = card.projects ?? (card.project ? [card.project] : []);
  const running = card.status === "running";
  return (
    <article
      data-testid="agent-tool-card"
      data-tool-name={card.name}
      data-status={card.status}
      aria-busy={running ? "true" : "false"}
      className={
        running
          ? "rounded-md border border-dashed border-border px-3 py-2 text-sm text-foreground"
          : "rounded-md border border-border bg-muted/30 px-3 py-2 text-sm text-foreground"
      }
    >
      <p className="text-xs text-muted-foreground">{running ? `Running ${card.name}` : card.name}</p>
      {card.code ? (
        <p data-testid="agent-tool-code" className="text-xs text-muted-foreground">{card.code}</p>
      ) : null}
      {projects.map((project) => (
        <ProjectLines key={project.id} project={project} />
      ))}
    </article>
  );
}
