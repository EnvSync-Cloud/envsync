import { createFileRoute } from "@tanstack/react-router";

import { RequestsPage, requestsSearch } from "@/components/requests/requests-page";
import { WaitingRequests } from "@/components/ui/waiting-tools";
import { loadPeople } from "@/data/projects.functions";
import { loadRequests } from "@/data/requests.functions";
import { useProject } from "@/lib/use-shell";

export const Route = createFileRoute("/_app/projects/$projectId/approvals")({
  staticData: { title: "Approvals", waiting: WaitingRequests },
  validateSearch: requestsSearch,
  // Opening a request changes the address and not the list.
  shouldReload: ({ cause }) => cause !== "stay",
  loader: async ({ params }) => {
    const [requests, people] = await Promise.all([
      loadRequests({ data: { projectId: params.projectId } }),
      loadPeople(),
    ]);
    return { requests, people };
  },
  component: Approvals,
});

function Approvals() {
  const project = useProject();
  const { requests, people } = Route.useLoaderData();
  return <RequestsPage key={project.id} project={project} requests={requests} people={people} />;
}
