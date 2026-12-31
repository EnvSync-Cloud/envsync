import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";

import { Gate } from "@/components/gate/gate";
import { AppError } from "@/lib/app-error";
import { rememberTokenHash } from "@/lib/dpop-proof";
import { moveToSecureLoopback } from "@/lib/secure-loopback";
import { completePkceLogin } from "@/server/session.server";
import { finishStepUp } from "@/server/step-up.server";

const finishPkce = createServerFn({ method: "POST" })
  .validator((data: { code: string; codeVerifier: string; redirectUri: string }) => data)
  .handler(async ({ data }) => completePkceLogin(data.code, data.codeVerifier, data.redirectUri));

const finishConfirm = createServerFn({ method: "POST" })
  .validator((data: { code: string; state: string }) => data)
  .handler(async ({ data }) => finishStepUp(data.code, data.state));

export const Route = createFileRoute("/auth/callback")({
  ssr: false,
  staticData: { title: "Signing in" },
  component: Callback,
});

function Callback() {
  const [problem, setProblem] = useState("");
  useEffect(() => {
    // The fragment holds the code. Move before replaceState drops it.
    if (moveToSecureLoopback()) return;
    const query = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.slice(1));
    window.history.replaceState({}, "", "/auth/callback");
    if (query.get("code") || query.get("access_token") || query.get("refresh_token")) {
      setProblem("That sign-in link put a credential in the query string. Start again.");
      return;
    }
    const code = hash.get("code") ?? "";
    const state = hash.get("state") ?? "";
    if (!code) {
      setProblem("It was stopped before the end. You can try again.");
      return;
    }
    const run = state.startsWith("su_")
      ? finishConfirm({ data: { code, state } }).then((path) => {
          window.location.replace(path);
        })
      : finishPkce({
          data: {
            code,
            codeVerifier: hash.get("code_verifier") ?? "",
            redirectUri: hash.get("redirect_uri") ?? "",
          },
        }).then((done) => {
          if (done?.accessTokenHash) rememberTokenHash(done.accessTokenHash);
          window.location.replace("/projects");
        });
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
