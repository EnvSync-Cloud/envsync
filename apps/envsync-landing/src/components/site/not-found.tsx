import { useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { button } from "@/components/ui/button";
import { Main, PageHead } from "@/components/page";
import { SiteLink } from "@/components/ui/site-link";
import { legacyTarget } from "@/lib/legacy-paths";

export function NotFound() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const moved = legacyTarget(pathname);

  useEffect(() => {
    if (!moved) return;
    // Targets that carry a query string (e.g. legacy invite splats rewriting
    // to /auth?invite_code=…) must preserve that query. TanStack navigate's
    // typed `to` does not accept a mixed path+search string, so hand the full
    // URL to the browser for those; keep the typed navigate for simple moves.
    if (moved.includes("?")) {
      if (typeof window !== "undefined") {
        window.location.replace(moved);
      }
      return;
    }
    const [to, hash] = moved.split("#");
    void navigate({ to: to as "/", hash, replace: true });
  }, [moved, navigate]);

  if (moved) return <Main className="min-h-[60vh]" />;
  return (
    <Main className="min-h-[60vh]">
      <PageHead
        centered
        title="There’s no page here."
        lead="The address may be old, or have a letter out of place."
      >
        <div className="mt-8 flex justify-center gap-2">
          <SiteLink href="/" className={button("main", "lg")}>
            Go to the homepage
          </SiteLink>
        </div>
      </PageHead>
    </Main>
  );
}
