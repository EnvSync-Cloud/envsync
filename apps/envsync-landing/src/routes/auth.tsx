import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { AuthCard } from "@/components/auth/auth-card";
import { McpOAuthCard } from "@/components/auth/mcp-oauth-card";
import { Logo } from "@/components/drawings/logo";
import { messageForAuthQueryError } from "@/lib/auth-api";
import { readPasswordReset } from "@/lib/auth-reset";
import {
  authorizeReturnMatches,
  fragmentCallbackUrl,
  takeCodeVerifier,
  takeOAuthState,
} from "@/lib/auth-handoff";
import {
  clearDeviceState,
  normalizeDeviceUserCode,
  readDevicePending,
  readDeviceUserCode,
} from "@/lib/device-auth";
import { runtimeConfig } from "@/lib/runtime-config";
import { hiddenSeo } from "@/lib/seo";

export const Route = createFileRoute("/auth")({
  // The card reads from the browser's address (invite_code, sid, email), which the prerender never sees.
  ssr: false,
  head: () =>
    hiddenSeo({
      title: "Sign in to EnvSync",
      description: "Sign in to EnvSync or create a new organization in one place.",
    }),
  component: Auth,
});

function Auth() {
  const oauth =
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("mode") === "oauth";
  if (oauth) return <McpOAuthAuth />;
  return <ProductAuth />;
}

function McpOAuthAuth() {
  const params = new URLSearchParams(window.location.search);
  return (
    <main className="grid min-h-dvh place-items-center bg-ground px-4 py-10">
      <div className="grid w-[min(100%,420px)] justify-items-center gap-8">
        <Logo className="h-8 w-auto text-ink" />
        <McpOAuthCard
          initialFlow={params.get("flow")?.trim() || ""}
          initialSocial={params.get("oauth_social")?.trim() || ""}
          initialError={params.get("oauth_error")?.trim() || ""}
        />
      </div>
    </main>
  );
}

/** rc.30 puts the code in the query. Atrium #115 puts it in the fragment. */
function authorizeValue(name: string): string {
  const query = new URLSearchParams(window.location.search).get(name)?.trim() || "";
  if (query) return query;
  return new URLSearchParams(window.location.hash.replace(/^#/, "")).get(name)?.trim() || "";
}

const HANDOFF_PROBLEM = "Sign-in was cancelled or the link expired. You can try again.";

function resetStore() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function ProductAuth() {
  const params = new URLSearchParams(window.location.search);
  const reset = readPasswordReset(window.location.search, resetStore());
  useEffect(() => {
    if (!reset.active) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("token")) return;
    url.searchParams.delete("token");
    const query = url.searchParams.toString();
    window.history.replaceState({}, "", `${url.pathname}${query ? `?${query}` : ""}${url.hash}`);
  }, [reset.active]);
  const code = authorizeValue("code");
  const oauthError = params.get("error")?.trim() || authorizeValue("error");
  const deviceFromQuery = params.get("mode") === "device";
  const userCodeFromQuery = normalizeDeviceUserCode(params.get("user_code") ?? "");
  const ticket = params.get("ticket")?.trim() || "";
  const keepDevice = deviceFromQuery || Boolean(code) || Boolean(ticket);
  if (!keepDevice) clearDeviceState();
  const [handoffProblem, setHandoffProblem] = useState("");
  const [deviceExchange, setDeviceExchange] = useState<{
    code: string;
    verifier: string;
    redirectUri: string;
  } | null>(null);
  const once = useRef(false);
  useEffect(() => {
    if (!code || once.current) return;
    once.current = true;
    const verifier = takeCodeVerifier();
    const state = authorizeValue("state");
    const expected = takeOAuthState();
    const redirectUri = `${window.location.origin}/auth`;
    const approvingDevice = deviceFromQuery || readDevicePending();
    window.history.replaceState({}, "", approvingDevice ? "/auth?mode=device" : "/auth");
    if (!authorizeReturnMatches({ verifier, state, expected })) {
      setHandoffProblem(HANDOFF_PROBLEM);
      return;
    }
    if (approvingDevice) {
      setDeviceExchange({ code, verifier, redirectUri });
      return;
    }
    const target = fragmentCallbackUrl(runtimeConfig.appBaseUrl, {
      code,
      codeVerifier: verifier,
      redirectUri,
      state,
    });
    window.location.replace(target);
  }, [code, deviceFromQuery]);
  return (
    <main className="grid min-h-dvh place-items-center bg-ground px-4 py-10">
      <div className="grid w-[min(100%,420px)] justify-items-center gap-8">
        <Logo className="h-8 w-auto text-ink" />
        <AuthCard
          initialSid={params.get("sid")?.trim() || ""}
          initialEmail={params.get("email")?.trim() || ""}
          inviteCode={params.get("invite_code")?.trim() || ""}
          initialTicket={params.get("ticket")?.trim() || ""}
          initialSsoResult={params.get("sso")?.trim() || ""}
          initialError={
            handoffProblem ||
            (!code && oauthError ? messageForAuthQueryError(oauthError) || HANDOFF_PROBLEM : "")
          }
          initialResetToken={reset.active ? reset.token : null}
          deviceMode={keepDevice && (deviceFromQuery || deviceExchange !== null || readDevicePending() || Boolean(userCodeFromQuery))}
          initialUserCode={userCodeFromQuery || readDeviceUserCode()}
          deviceExchange={deviceExchange}
        />
      </div>
    </main>
  );
}
