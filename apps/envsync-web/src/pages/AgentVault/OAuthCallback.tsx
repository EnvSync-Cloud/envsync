import { useLayoutEffect, useState } from "react";
import { Link } from "react-router-dom";

import { apiRequest } from "@/api/base";
import { orgAgentAccessPath } from "@/lib/app-routes";

import { takeConnectorOAuthReturn } from "./connector-oauth";

export default function ConnectorOAuthCallback() {
  const [message, setMessage] = useState("Finishing connector authorization...");
  const [failed, setFailed] = useState(false);

  useLayoutEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    const providerError = params.get("error");
    window.history.replaceState({}, "", orgAgentAccessPath() + "/oauth/callback");

    if (providerError || !code || !state) {
      setFailed(true);
      setMessage("Authorization did not complete. Return to Agent Access and try again.");
      return;
    }

    const stored = takeConnectorOAuthReturn(state);
    if (!stored) {
      setFailed(true);
      setMessage("This authorization session expired. Return to Agent Access and try again.");
      return;
    }

    let cancelled = false;
    void apiRequest<{ status: string }>(
      `/api/machine_vault/access-groups/${encodeURIComponent(stored.group)}/oauth/${encodeURIComponent(stored.integrationId)}/callback`,
      {
        method: "POST",
        body: JSON.stringify({
          code,
          state,
          redirect_uri: `${window.location.origin}/org/agent-access/oauth/callback`,
        }),
      },
    )
      .then(() => {
        if (cancelled) return;
        window.location.assign(`${orgAgentAccessPath()}?group=${encodeURIComponent(stored.group)}`);
      })
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
        setMessage("Authorization could not be completed. Return to Agent Access and try again.");
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 p-6" data-testid="connector-oauth-callback">
      <p className="text-sm text-muted-foreground">{message}</p>
      {failed ? (
        <Link className="text-sm underline" to={orgAgentAccessPath()} data-testid="connector-oauth-back">
          Back to Agent Access
        </Link>
      ) : null}
    </div>
  );
}
