import { createFileRoute, notFound, Outlet, useNavigate } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";
import { Page } from "@/components/ui/page";
import { Empty } from "@/components/ui/states";

/** Checks the project in the address. Pages below read it with `(await parentMatchPromise).loaderData`. */
export const Route = createFileRoute("/_app/projects/$projectId")({
  loader: async ({ parentMatchPromise, params }) => {
    const projects = (await parentMatchPromise).loaderData?.projects ?? [];
    const project = projects.find((one) => one.id === params.projectId);
    if (!project) throw notFound();
    return project;
  },
  component: Outlet,
  notFoundComponent: Missing,
});

function Missing() {
  const navigate = useNavigate();
  return (
    <Page title="Project">
      <Empty
        icon="Project"
        title="This project isn't here"
        action={<Button onClick={() => navigate({ to: "/projects" })}>Back to projects</Button>}
      >
        It was deleted, or it belongs to another organization.
      </Empty>
    </Page>
  );
}
