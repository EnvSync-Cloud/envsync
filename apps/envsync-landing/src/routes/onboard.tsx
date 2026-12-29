import { createFileRoute } from "@tanstack/react-router";

import { OnboardSession } from "@/components/onboarding/onboard-session";
import { hiddenSeo } from "@/lib/seo";

export const Route = createFileRoute("/onboard")({
  // The terminal's session is in the address, which the build never sees.
  ssr: false,
  head: () =>
    hiddenSeo({
      title: "Sign in from your terminal | EnvSync",
      description: "Finish what envsync onboard started in your terminal.",
    }),
  component: Onboard,
});

function Onboard() {
  const params = new URLSearchParams(window.location.search);
  return (
    <OnboardSession
      sessionId={params.get("sid")?.trim() || ""}
      emailHint={params.get("email")?.trim() || ""}
    />
  );
}
