import { useMatch, useNavigate, useRouter } from "@tanstack/react-router";

import { Gate } from "@/components/gate/gate";
import { AppError } from "@/lib/app-error";
import { leave } from "@/lib/leave";
import { useBusy } from "@/lib/use-busy";
import { useHasShell } from "@/lib/use-shell";

import { Button } from "./button";
import { Page } from "./page";
import { Empty, Skeleton } from "./states";

/** The page's name before its data is here. Each route gives it as `staticData.title`. */
const useRouteTitle = () => useMatch({ strict: false }).staticData.title ?? "";

/** While a page's data is on its way. All but the rows stays put, so only they change when it lands. */
export function PagePending() {
  const { title = "", note, waiting: Waiting } = useMatch({ strict: false }).staticData;
  if (!useHasShell()) return <div className="gate" role="status" aria-label="Loading" />;
  return (
    <Page
      title={title}
      note={note}
      tools={
        Waiting && (
          <div className="tools-waiting" inert>
            <Waiting />
          </div>
        )
      }
    >
      <Skeleton />
    </Page>
  );
}

export function PageError({ error }: { error: unknown }) {
  const title = useRouteTitle();
  const inFrame = useHasShell();
  const router = useRouter();
  const [busy, run] = useBusy();
  const reached = error instanceof AppError && error.status < 500;
  const reason = `${reached ? error.message : "EnvSync couldn't reach the server."} Nothing you saved is lost.`;
  const again = (
    <Button icon="Sync" busy={busy && "Trying…"} onClick={() => run(() => router.invalidate())}>
      Try again
    </Button>
  );
  if (!inFrame) {
    return (
      <Gate title="EnvSync didn't load" note={reason}>
        {again}
      </Gate>
    );
  }
  return (
    <Page title={title}>
      <Empty icon="Warn" title={`${title || "This page"} didn't load`} action={again}>
        {reason}
      </Empty>
    </Page>
  );
}

export function PageMissing() {
  const inFrame = useHasShell();
  const navigate = useNavigate();
  const title = "There's nothing at this address";
  const reason = "The page may have moved, or the link may be incomplete.";
  // Outside the frame the address may name an organization that isn't theirs, so it starts over.
  const open = () => (inFrame ? navigate({ to: "/projects" }) : leave("/projects"));
  const back = <Button onClick={open}>Go to projects</Button>;
  if (!inFrame) {
    return (
      <Gate title={title} note={reason}>
        {back}
      </Gate>
    );
  }
  return (
    <Page title="Not found">
      <Empty icon="Search" title={title} action={back}>
        {reason}
      </Empty>
    </Page>
  );
}
