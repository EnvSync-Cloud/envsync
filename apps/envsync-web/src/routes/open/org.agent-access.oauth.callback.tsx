import { createFileRoute } from "@tanstack/react-router";

import { Gate } from "@/components/gate/gate";
import { finishConnectorLogin } from "@/data/entry.functions";

export const Route = createFileRoute("/org/agent-access/oauth/callback")({
  staticData: { title: "Connecting" },
  validateSearch: (search: Record<string, unknown>) => ({
    code: String(search.code ?? ""),
    state: String(search.state ?? ""),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => finishConnectorLogin({ data: deps }),
  component: Failed,
});

function Failed() {
  const { problem } = Route.useLoaderData();
  return (
    <Gate title="That wasn't connected" note={problem}>
      <a className="btn" data-look="main" href="/agents">
        Back to agents
      </a>
    </Gate>
  );
}
