import { createFileRoute } from "@tanstack/react-router";

import { authorizeArmLocation, pkceRedirectAllowlist } from "@/lib/authorize-arm";
import { armAuthorize } from "@/server/session.server";
import { serverEnv } from "@/server/env.server";

/** Sets the state cookie, then continues to Atrium. Anything else goes back to sign-in. */
export const Route = createFileRoute("/auth/arm")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const { authUrl, appUrl } = serverEnv();
        const location = authorizeArmLocation({
          next: url.searchParams.get("next") ?? "",
          state: url.searchParams.get("state") ?? "",
          authUrl,
          allowedRedirects: pkceRedirectAllowlist({
            appUrl,
            landingPageUrl: process.env.LANDING_PAGE_URL,
          }),
        });
        if (!location) {
          return new Response(null, { status: 302, headers: { Location: "/login" } });
        }
        await armAuthorize(url.searchParams.get("state") ?? "");
        return new Response(null, { status: 302, headers: { Location: location } });
      },
    },
  },
});
