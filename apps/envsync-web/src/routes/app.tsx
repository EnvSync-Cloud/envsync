import { createFileRoute, notFound, Outlet, redirect } from "@tanstack/react-router";

import { Frame } from "@/components/shell/frame";
import { useOneOrganization } from "@/components/shell/use-one-organization";
import { loadShell, openOrganization } from "@/data/session.functions";
import { canLead, isOpenPath, joinAddress, splitAddress } from "@/lib/org-address";
import { useShell } from "@/lib/use-shell";

/** The organization this document came with. Undefined when it opened outside the dashboard. */
const arrivedIn =
  typeof window === "undefined" || isOpenPath(window.location.pathname)
    ? undefined
    : splitAddress(window.location.pathname).slug;

export const Route = createFileRoute("/_app")({
  // Loaders run side by side, so the organization has to be right before any of them starts.
  beforeLoad: async ({ location }) => {
    const [pathname = "/"] = location.publicHref.split(/[?#]/);
    const { slug, path } = splitAddress(pathname);
    if (typeof window !== "undefined") {
      if (slug === arrivedIn) return;
      // What this tab has loaded belongs to the other organization. The server opens this one.
      window.location.reload();
      return new Promise<void>(() => {});
    }
    const current = await openOrganization({ data: slug });
    if (current === null) throw notFound();
    if (current === slug || !canLead(current)) return;
    const page = joinAddress({ slug: current, path: path === "/" ? "/projects" : path });
    throw redirect({ href: page + location.searchStr, replace: true });
  },
  loader: () => loadShell(),
  // Counts and names can be a little old. Every change made here reloads them at once.
  staleTime: 30_000,
  component: Dashboard,
});

function Dashboard() {
  useOneOrganization(useShell().org);
  return (
    <Frame>
      <Outlet />
    </Frame>
  );
}
