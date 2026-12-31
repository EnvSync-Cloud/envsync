import { createFileRoute } from "@tanstack/react-router";

import { RequestsPage, requestsSearch } from "@/components/requests/requests-page";
import { WaitingRequests } from "@/components/ui/waiting-tools";
import { loadPeople } from "@/data/projects.functions";
import { loadAgentChanges, loadRequests } from "@/data/requests.functions";
import { accessOf } from "@/lib/access";

export const Route = createFileRoute("/_app/requests")({
  staticData: { title: "Change Requests", waiting: () => <WaitingRequests agents /> },
  validateSearch: requestsSearch,
  // Opening a request changes the address and not the list.
  shouldReload: ({ cause }) => cause !== "stay",
  loader: async ({ parentMatchPromise }) => {
    const can = accessOf((await parentMatchPromise).loaderData!);
    const [requests, people, agentChanges] = await Promise.all([
      loadRequests({ data: {} }),
      loadPeople(),
      can.requests && can.has("mcp_server") ? loadAgentChanges() : null,
    ]);
    return { requests, people, agentChanges };
  },
  component: ChangeRequests,
});

function ChangeRequests() {
  const { requests, people, agentChanges } = Route.useLoaderData();
  return <RequestsPage requests={requests} people={people} agentChanges={agentChanges} />;
}
