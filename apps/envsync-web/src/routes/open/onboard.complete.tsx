import { createFileRoute, Link } from "@tanstack/react-router";

import { Gate } from "@/components/gate/gate";
import { finishOnboarding } from "@/data/entry.functions";

export const Route = createFileRoute("/onboard/complete")({
  ssr: false,
  staticData: { title: "Finishing setup" },
  validateSearch: (search: Record<string, unknown>): { sid?: string; n?: string } => ({
    ...(search.sid ? { sid: String(search.sid) } : {}),
    ...(search.n ? { n: String(search.n) } : {}),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps: { sid = "", n = "" } }) => finishOnboarding({ data: { sid, nonce: n } }),
  component: Finished,
});

function Finished() {
  const failed = Route.useLoaderData();
  if (failed) {
    return (
      <Gate title="Sign-in didn't finish" note={failed.problem}>
        <a className="btn" data-look="main" href="/login">
          Go to sign in
        </a>
      </Gate>
    );
  }
  return (
    <Gate
      title="You're set. Your agent has it from here."
      note="Go back to it. It is creating your project and sending your keys now, so there is nothing more to do here."
    >
      <Link className="btn" data-look="main" to="/projects">
        Go to my dashboard
      </Link>
    </Gate>
  );
}
