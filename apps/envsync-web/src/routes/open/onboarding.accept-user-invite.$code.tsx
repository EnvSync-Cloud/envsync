import { createFileRoute } from "@tanstack/react-router";

import { redirectLegacyInvitation } from "@/data/entry.functions";

/** Older invite emails used this address. Hosted opens the landing card; self-host uses `/accept-invite`. */
export const Route = createFileRoute("/onboarding/accept-user-invite/$code")({
  staticData: { title: "Your invitation" },
  loader: ({ params }) => redirectLegacyInvitation({ data: params.code }),
  component: () => null,
});
