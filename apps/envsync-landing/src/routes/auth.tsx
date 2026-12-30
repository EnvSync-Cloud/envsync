import { createFileRoute } from "@tanstack/react-router";

import { AuthCard } from "@/components/auth/auth-card";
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
  return (
    <AuthCard
      initialSid={params.get("sid")?.trim() || ""}
      initialEmail={params.get("email")?.trim() || ""}
      inviteCode={params.get("invite_code")?.trim() || ""}
      initialTicket={params.get("ticket")?.trim() || ""}
      initialSsoResult={params.get("sso")?.trim() || ""}
    />
  );
}
