import { createFileRoute } from "@tanstack/react-router";

import { KeysPage } from "@/components/keys/keys-page";
import { WaitingKeys } from "@/components/ui/waiting-tools";
import { loadKeysPage } from "@/data/keys.functions";
import { keysSearch } from "@/lib/keys";

export const Route = createFileRoute("/_app/projects/$projectId/variables")({
  staticData: { title: "Variables", waiting: () => <WaitingKeys kind="variables" /> },
  validateSearch: keysSearch,
  // Opening a key changes the address and not the data.
  shouldReload: ({ cause }) => cause !== "stay",
  loader: async ({ parentMatchPromise }) => loadKeysPage((await parentMatchPromise).loaderData!, "variables"),
  component: Variables,
});

function Variables() {
  const { projectId } = Route.useParams();
  const { sets, people } = Route.useLoaderData();
  return <KeysPage key={projectId} kind="variables" sets={sets} people={people} />;
}
