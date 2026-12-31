import { createFileRoute, notFound, Outlet, redirect } from "@tanstack/react-router";

import { Frame } from "@/components/shell/frame";
import { useOneOrganization } from "@/components/shell/use-one-organization";
import { loadShell, openOrganization } from "@/data/session.functions";
import { canLead, joinAddress, splitAddress } from "@/lib/org-address";
import { useShell } from "@/lib/use-shell";

export const Route = createFileRoute("/_app")({
  // The device key lives in this browser. Loaders run here so each API call can be signed.
  ssr: false,
  beforeLoad: async ({ location }) => {
    const [pathname = "/"] = location.publicHref.split(/[?#]/);
    const { slug, path } = splitAddress(pathname);
    if (typeof window === "undefined") return;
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
