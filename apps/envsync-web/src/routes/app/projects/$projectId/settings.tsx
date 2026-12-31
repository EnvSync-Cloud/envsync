import { createFileRoute } from "@tanstack/react-router";

import { DeleteProject } from "@/components/project-settings/delete-project";
import { General } from "@/components/project-settings/general";
import { ServiceTokens } from "@/components/project-settings/service-tokens";
import { Values } from "@/components/project-settings/values";
import { Page } from "@/components/ui/page";
import { loadTokens } from "@/data/project-settings.functions";
import { AppError, rethrowDpopChallenge } from "@/lib/app-error";
import { useAccess } from "@/lib/use-shell";

export const Route = createFileRoute("/_app/projects/$projectId/settings")({
  staticData: { title: "Settings" },
  loader: async ({ params }) => {
    try {
      return { tokens: await loadTokens({ data: params.projectId }) };
    } catch (error) {
      rethrowDpopChallenge(error);
      if (error instanceof AppError && error.status === 403) return { tokens: null };
      throw error;
    }
  },
  component: Settings,
});

function scrollTo(id: string) {
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById(id)?.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
}

function Settings() {
  const { projectId } = Route.useParams();
  const { tokens } = Route.useLoaderData();
  const can = useAccess();
  const parts = [
    ["general", "General"],
    ["values", "Values"],
    ["tokens", "Service tokens"],
    can.admin && ["delete", "Delete"],
  ].filter((part) => !!part);
  return (
    <Page title="Settings" allowed={can.edit || can.keys} needs="Project settings are for people who can edit.">
      <div className="settings">
        <nav aria-label="On this page">
          {parts.map(([id, name]) => (
            <button key={id} type="button" onClick={() => scrollTo(id!)}>
              {name}
            </button>
          ))}
        </nav>
        <div className="settings-body" key={projectId}>
          <General />
          <Values />
          <ServiceTokens tokens={tokens} />
          {can.admin && <DeleteProject />}
        </div>
      </div>
    </Page>
  );
}
