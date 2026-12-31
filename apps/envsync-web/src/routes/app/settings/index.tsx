import { createFileRoute, redirect } from "@tanstack/react-router";

import { accessOf } from "@/lib/access";
import { settingsHome } from "@/lib/nav";

export const Route = createFileRoute("/_app/settings/")({
  loader: async ({ parentMatchPromise }) => {
    const shell = (await parentMatchPromise).loaderData!;
    throw redirect({ to: settingsHome(accessOf(shell)), replace: true });
  },
});
