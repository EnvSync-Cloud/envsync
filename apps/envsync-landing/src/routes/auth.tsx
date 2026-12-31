import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";

import { AuthCard } from "@/components/auth/auth-card";
import { Logo } from "@/components/drawings/logo";
import { fragmentCallbackUrl, takeCodeVerifier } from "@/lib/auth-handoff";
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
  const params = new URLSearchParams(window.location.search);
  const code = params.get("code")?.trim() || "";
  useEffect(() => {
    if (!code) return;
    const verifier = takeCodeVerifier();
    const redirectUri = `${window.location.origin}/auth`;
    if (!verifier) return;
    const target = fragmentCallbackUrl(runtimeConfig.appBaseUrl, {
      code,
      codeVerifier: verifier,
      redirectUri,
    });
    window.location.replace(target);
  }, [code]);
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
        />
      </div>
    </main>
  );
}
