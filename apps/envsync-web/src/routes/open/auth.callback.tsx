import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";

import { Gate } from "@/components/gate/gate";
import { planAuthCallback } from "@/lib/auth-callback";
import { AppError } from "@/lib/app-error";
import { rememberTokenHash } from "@/lib/dpop-proof";
import { completePkceLogin, finishLogin, type CodeCompletion } from "@/server/session.server";
import { finishStepUp } from "@/server/step-up.server";

const finishPkce = createServerFn({ method: "POST" })
  .validator((data: { code: string; codeVerifier: string; redirectUri: string; state: string }) => data)
  .handler(async ({ data }) =>
    completePkceLogin(data.code, data.codeVerifier, data.redirectUri, data.state),
  );

const finishSession = createServerFn({ method: "POST" })
  .validator((data: { code: string; state: string }) => data)
  .handler(async ({ data }) => finishLogin(data.code, data.state));

const finishConfirm = createServerFn({ method: "POST" })
  .validator((data: { code: string; state: string }) => data)
  .handler(async ({ data }) => finishStepUp(data.code, data.state));

export const Route = createFileRoute("/auth/callback")({
  ssr: false,
  staticData: { title: "Signing in" },
  component: Callback,
});

function finish(done: CodeCompletion) {
  if (done.kind === "no_organization") {
    if (done.continueAt) {
      window.location.replace(done.continueAt);
      return;
    }
    throw new AppError("This account isn't in an organization yet.", 403, "NO_ORGANIZATION");
  }
  if (done.accessTokenHash) rememberTokenHash(done.accessTokenHash);
  window.location.replace("/projects");
}

function Callback() {
  const [problem, setProblem] = useState("");
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    const plan = planAuthCallback(window.location.search, window.location.hash);
    window.history.replaceState({}, "", "/auth/callback");
    if (plan.type === "reject_query") {
      setProblem("That sign-in link put a credential in the query string. Start again.");
      return;
    }
    if (plan.type === "cancelled" || plan.type === "company") {
      setProblem(plan.message);
      return;
    }
    const run =
      plan.type === "step_up"
        ? finishConfirm({ data: { code: plan.code, state: plan.state } }).then((path) => {
            window.location.replace(path);
          })
        : plan.type === "session"
          ? finishSession({ data: { code: plan.code, state: plan.state } }).then(finish)
          : finishPkce({ data: plan }).then(finish);
    run.catch((cause: unknown) => {
      setProblem(cause instanceof AppError ? cause.message : "Sign-in didn't finish.");
    });
  }, []);
  if (!problem) return <Gate title="Signing in" note="This only takes a moment." />;
  return (
    <Gate title="Sign-in didn't finish" note={problem}>
      <a className="btn" data-look="main" href="/login">
        Back to sign-in
      </a>
    </Gate>
  );
}
