import { createFileRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { ActivityActions } from "@/components/activity/activity-actions";
import { ActivityList } from "@/components/activity/activity-list";
import { ActivityTools, KINDS, TIMES } from "@/components/activity/activity-tools";
import { detailsOf, phraseOf, projectOf } from "@/components/activity/describe";
import { Button } from "@/components/ui/button";
import { Page } from "@/components/ui/page";
import { Empty } from "@/components/ui/states";
import { type ActivityFilters, type Entry, loadActivity } from "@/data/activity.functions";
import { type Colleague, loadPeople } from "@/data/projects.functions";
import { AppError, rethrowDpopChallenge } from "@/lib/app-error";
import { texts } from "@/lib/search";
import { type PageOf, usePages } from "@/lib/use-pages";
import { useShell } from "@/lib/use-shell";

const known = <K extends string>(names: Record<K, string>, name?: string) =>
  name && Object.hasOwn(names, name) ? (name as K) : undefined;

function readFilters(search: Record<string, unknown>): ActivityFilters {
  const { q, person, about, time } = texts("q", "person", "about", "time")(search);
  return { q, person, about: known(KINDS, about), time: known(TIMES, time) };
}

export const Route = createFileRoute("/_app/activity")({
  staticData: { title: "Activity", waiting: Waiting },
  validateSearch: readFilters,
  // Without `loaderDeps`, so a slow search keeps the page, and the focus in its search box, in place.
  // The router then has to be told that a new filter needs new data.
  shouldReload: ({ cause }) => cause === "stay" || undefined,
  loader: async ({ location }) => {
    const filters = readFilters(location.search);
    try {
      const [first, people] = await Promise.all([loadActivity({ data: { ...filters, page: 1 } }), loadPeople()]);
      return { filters, first, people };
    } catch (error) {
      rethrowDpopChallenge(error);
      if (error instanceof AppError && error.status === 403) return null;
      throw error;
    }
  },
  component: Activity,
});

const NEEDS = "The activity log is for Org Admins. A role with the Audit logs permission opens it too.";

function Activity() {
  const data = Route.useLoaderData();
  return data ? <Log {...data} /> : <Page title="Activity" allowed={false} needs={NEEDS} />;
}

/** `filters` are the ones `first` was loaded with. The address can already be ahead of them. */
type LogProps = { filters: ActivityFilters; first: PageOf<Entry>; people: Colleague[] };

function Log({ filters, first, people }: LogProps) {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { projects } = useShell();
  const { items, more, busy, showMore } = usePages(first, (page) => loadActivity({ data: { ...filters, page } }));
  const words = ({ by, action, subject }: Entry) => ({
    person: people.find((one) => one.id === by)?.name ?? "Someone who left",
    action: phraseOf(action),
    on: projectOf(subject, projects) ?? "",
    details: detailsOf(subject, { projects, people }),
  });
  const filtered = Object.values(filters).some(Boolean);
  return (
    <Page
      title="Activity"
      // The API says how many pages there are, but not how many entries.
      count={more ? undefined : items.length}
      actions={<ActivityActions filters={filters} hasEntries={items.length > 0} words={words} />}
      tools={
        (items.length > 0 || filtered) && (
          <ActivityTools
            filters={search}
            people={people}
            onChange={(change) => void navigate({ search: (now) => ({ ...now, ...change }), replace: true })}
          />
        )
      }
    >
      {items.length > 0 && (
        <div className="log">
          <ActivityList entries={items} people={people} words={words} />
          {more && (
            <Button busy={busy && "Loading…"} onClick={() => void showMore()}>
              Show more
            </Button>
          )}
        </div>
      )}
      {items.length === 0 && filtered && (
        <Empty
          icon="Search"
          title="Nothing matches these filters"
          action={<Button onClick={() => void navigate({ search: {}, replace: true })}>Clear the filters</Button>}
        />
      )}
      {items.length === 0 && !filtered && (
        <Empty sketch="log" title="No activity yet">
          Every change, sign-in and command shows up here, with who did it.
        </Empty>
      )}
    </Page>
  );
}

function Waiting(): ReactNode {
  return <ActivityTools filters={Route.useSearch()} people={[]} onChange={() => {}} />;
}
