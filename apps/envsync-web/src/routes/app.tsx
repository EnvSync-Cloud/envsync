import { createFileRoute, Outlet } from "@tanstack/react-router";

import { Frame } from "@/components/shell/frame";
import { loadShell } from "@/data/session.functions";

export const Route = createFileRoute("/_app")({
  loader: () => loadShell(),
  // Counts and names can be a little old. Every change made here reloads them at once.
  staleTime: 30_000,
  component: () => (
    <Frame>
      <Outlet />
    </Frame>
  ),
});
