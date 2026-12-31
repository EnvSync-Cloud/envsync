import { createFileRoute } from "@tanstack/react-router";

import { adoptCompanyLogin } from "@/server/company.server";

/** The API limits its cookies to addresses under `/api`, so only one of those can pick them up. */
export const Route = createFileRoute("/api/session/company")({
  server: {
    handlers: {
      GET: async () => {
        const signedIn = await adoptCompanyLogin();
        const location = signedIn ? "/projects" : "/auth/callback?error=company";
        return new Response(null, { status: 302, headers: { Location: location } });
      },
    },
  },
});
