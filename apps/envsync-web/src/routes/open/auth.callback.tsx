import { createFileRoute, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

import { Gate } from "@/components/gate/gate";
import { AppError } from "@/lib/app-error";
import { finishLogin } from "@/server/session.server";
import { finishStepUp, isStepUpState } from "@/server/step-up.server";

/** A company's sign-in page can only lead back here, with cookies instead of a code. */
const COMPANY = "/api/session/company";

type Outcome = { to: string } | { title: string; problem: string };

const complete = createServerFn({ method: "POST" })
  .validator((data: { code: string; state: string; error: string }) => data)
  .handler(async ({ data: { code, state, error } }): Promise<Outcome> => {
    if (!code && !state && !error) return { to: COMPANY };
    const confirming = isStepUpState(state);
    const title = confirming ? "That wasn't confirmed" : "Sign-in didn't finish";
    // The sign-in service sends someone who cancelled back without a code.
    if (!code || !state) return { title, problem: "It was stopped before the end. You can try again." };
    try {
      if (confirming) return { to: await finishStepUp(code, state) };
      await finishLogin(code, state);
      // The session cookie was just set, so this request cannot read the organization yet.
      // The next request's shell puts the slug in front: `/acme/projects`.
      return { to: "/projects" };
    } catch (cause) {
      if (cause instanceof AppError) return { title, problem: cause.message };
      throw cause;
    }
  });

export const Route = createFileRoute("/auth/callback")({
  staticData: { title: "Signing in" },
  validateSearch: (search: Record<string, unknown>) => ({
    code: String(search.code ?? ""),
    state: String(search.state ?? ""),
    error: String(search.error ?? ""),
  }),
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    const outcome = await complete({ data: deps });
    if ("to" in outcome) throw redirect({ href: outcome.to, replace: true });
    return outcome;
  },
  component: Failed,
});

function Failed() {
  const { title, problem } = Route.useLoaderData();
  const confirming = Route.useSearch({ select: ({ state }) => state.startsWith("su_") });
  return (
    <Gate title={title} note={problem}>
      <a className="btn" data-look="main" href={confirming ? "/projects" : "/login"}>
        {confirming ? "Back to the dashboard" : "Back to sign-in"}
      </a>
    </Gate>
  );
}
