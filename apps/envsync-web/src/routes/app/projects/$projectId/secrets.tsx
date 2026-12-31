import { createFileRoute } from "@tanstack/react-router";

import { KeysPage } from "@/components/keys/keys-page";
import { WaitingKeys } from "@/components/ui/waiting-tools";
import { loadKeysPage } from "@/data/keys.functions";
import { keysSearch } from "@/lib/keys";

export const Route = createFileRoute("/_app/projects/$projectId/secrets")({
  staticData: { title: "Secrets", waiting: () => <WaitingKeys kind="secrets" /> },
  validateSearch: keysSearch,
  // Opening a key changes the address and not the data.
  shouldReload: ({ cause }) => cause !== "stay",
  loader: async ({ parentMatchPromise }) => loadKeysPage((await parentMatchPromise).loaderData!, "secrets"),
  component: Secrets,
});

function Secrets() {
  const { projectId } = Route.useParams();
  const { sets, people } = Route.useLoaderData();
  return <KeysPage key={projectId} kind="secrets" sets={sets} people={people} />;
}
