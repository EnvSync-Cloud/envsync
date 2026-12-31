import { createFileRoute } from "@tanstack/react-router";

import { Gate } from "@/components/gate/gate";
import { Button } from "@/components/ui/button";
import { beginLogin, loadLogin } from "@/data/entry.functions";
import { leave } from "@/lib/leave";
import { useBusy } from "@/lib/use-busy";

/**
 * Not a sign-in form. Hosted visitors are sent to the landing auth card, and
 * self-hosted visitors to the operator's sign-in page. This route only stays
 * on screen when a company sign-in has already failed.
 */
export const Route = createFileRoute("/login")({
  staticData: { title: "Sign in to EnvSync" },
  validateSearch: (search: Record<string, unknown>): { sso?: "failed" } =>
    search.sso === "failed" ? { sso: "failed" } : {},
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => loadLogin({ data: deps }),
  component: SignInFailed,
});

function SignInFailed() {
  const { problem } = Route.useLoaderData();
  const [busy, run] = useBusy();
  const again = () =>
    run(async () => {
      await leave(await beginLogin({ data: {} }));
    });
  return (
    <Gate title="Sign-in didn't finish" note={problem} onSubmit={() => void again()}>
      <Button type="submit" look="main" busy={busy && "One moment…"}>
        Try again
      </Button>
    </Gate>
  );
}
