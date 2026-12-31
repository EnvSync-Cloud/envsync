import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { HistoryTools, isRange, rangeOf, type RecoverySearch } from "@/components/recovery/history-tools";
import { Rewind } from "@/components/recovery/rewind";
import { SnapshotDetail } from "@/components/recovery/snapshot-detail";
import { SnapshotList } from "@/components/recovery/snapshot-list";
import { Button } from "@/components/ui/button";
import { Page } from "@/components/ui/page";
import { Empty, Note } from "@/components/ui/states";
import { loadPeople } from "@/data/projects.functions";
import { loadHistory, loadOlder } from "@/data/recovery.functions";
import type { Environment, Project } from "@/data/session.functions";
import { formatDay, timeAgo, useHydrated } from "@/lib/format";
import { projectPath } from "@/lib/nav";
import { texts } from "@/lib/search";
import { usePages } from "@/lib/use-pages";
import { useAccess, useProject, useProjectOrNull } from "@/lib/use-shell";

const NOTE =
  "Every change you make saves a snapshot of the whole environment, and going back adds a new one. Automatic rotation and certificate renewal change a value without saving one.";

export const Route = createFileRoute("/_app/projects/$projectId/recovery")({
  staticData: { title: "Recovery", note: NOTE, waiting: Waiting },
  validateSearch: (search): RecoverySearch => {
    const { kind, range, ...rest } = texts("kind", "env", "snapshot", "range", "from", "to")(search);
    return {
      ...rest,
      kind: kind === "secrets" || kind === "variables" ? kind : undefined,
      range: isRange(range) && range !== "all" ? range : undefined,
    };
  },
  loaderDeps: ({ search: { snapshot: _, ...search } }) => search,
  loader: async ({ parentMatchPromise, deps }) => {
    const project = (await parentMatchPromise).loaderData!;
    const { kind, env } = placeOf(project, deps);
    if (!env) return null;
    const place = { projectId: project.id, envId: env.id, kind };
    const [history, people] = await Promise.all([
      loadHistory({ data: { ...place, range: rangeOf(deps) } }),
      loadPeople(),
    ]);
    return { history, people };
  },
  component: Recovery,
});

function placeOf(project: Project, search: RecoverySearch) {
  const environments = project.environments;
  return {
    kind: project.secrets ? (search.kind ?? "secrets") : "variables",
    env: environments.find((one) => one.id === search.env) ?? environments.find((one) => one.isDefault) ?? environments[0],
  } as const;
}

function Recovery() {
  const project = useProject();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const can = useAccess();
  const data = Route.useLoaderData();
  const { kind, env } = placeOf(project, search);
  const change = (next: RecoverySearch) =>
    void navigate({ to: ".", search: { ...search, snapshot: undefined, ...next } as never, replace: true });

  return (
    <Page
      title="Recovery"
      allowed={can.view && can.recovery}
      needs={
        can.view
          ? "Your plan doesn't include going back in time."
          : "Recovery shows old values, so it needs access to this project's secrets."
      }
      note={NOTE}
      tools={
        env && (
          <HistoryTools
            search={search}
            kind={kind}
            env={env}
            environments={project.environments}
            hasSecrets={project.secrets}
            onChange={change}
          />
        )
      }
    >
      {kind === "secrets" && !project.managed && (
        <div className="strip">
          <Note icon="Lock">
            Only you hold the key to this project, so EnvSync can't open its secrets. Use them on your own
            computer: <code>envsync run --private-key private_key.pem --command "npm start"</code>
          </Note>
        </div>
      )}
      {env && data ? (
        <History
          key={`${env.id}/${kind}`}
          env={env}
          kind={kind}
          data={data}
          onShowAll={() => change({ range: undefined, from: undefined, to: undefined })}
        />
      ) : (
        <Empty sketch="history" title="This project has no environments yet">
          Snapshots belong to an environment, so add one first.
        </Empty>
      )}
    </Page>
  );
}

type HistoryProps = {
  env: Environment;
  kind: "secrets" | "variables";
  data: NonNullable<ReturnType<typeof Route.useLoaderData>>;
  onShowAll: () => void;
};

function History({ env, kind, data: { history, people }, onShowAll }: HistoryProps) {
  const project = useProject();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const can = useAccess();
  const local = useHydrated();
  const place = { projectId: project.id, envId: env.id, kind };
  const { items, more, busy, showMore } = usePages(history, (page) =>
    loadOlder({ data: { ...place, range: rangeOf(search), page } }),
  );
  const [picked, setPicked] = useState(search.snapshot ?? null);
  const { current, denied } = history;

  if (denied) {
    return (
      <Empty icon="Policy" title="You don't have access to this">
        Recovery shows old values, so it needs access to the {kind} in {env.name}.
      </Empty>
    );
  }
  if (!current) {
    const add = () =>
      navigate({ to: projectPath(project.id, kind), search: { create: true, env: env.id } as never });
    return (
      <Empty
        sketch="history"
        title={`No history for ${kind} in ${env.name}`}
        action={
          can.edit && (
            <Button look="main" icon="Plus" onClick={add}>
              {kind === "secrets" ? "Add secret" : "Add variable"}
            </Button>
          )
        }
      >
        Add a key and the first snapshot is saved by itself. From then on you can go back to any point.
      </Empty>
    );
  }
  const shown =
    items.find((one) => one.id === picked) ?? items.find((one) => one.id !== current.id) ?? items[0];
  if (!shown) {
    const backwards = search.range === "custom" && search.from && search.to && search.from > search.to;
    return (
      <Empty
        icon="Rollback"
        title={backwards ? "The start is after the end" : "No snapshots in this time"}
        action={<Button onClick={onShowAll}>Show all of it</Button>}
      >
        <span suppressHydrationWarning>The last change was {timeAgo(current.at, local).replace(/^(Just|Yesterday)/, (word) => word.toLowerCase())}.</span>
      </Empty>
    );
  }

  const newest = items[0]!;
  const oldest = items[items.length - 1]!;
  return (
    <div className="recovery">
      {items.length > 1 && (
        <div className="recovery-line">
          <Rewind
            label="Snapshot"
            moments={items.map((one) => ({ value: one.id, label: formatDay(one.at, local) })).reverse()}
            value={shown.id}
            onPick={setPicked}
            ends={[timeAgo(oldest.at, local), newest.id === current.id ? "Now" : timeAgo(newest.at, local)]}
          />
        </div>
      )}
      <SnapshotList
        snapshots={items}
        people={people}
        picked={shown.id}
        current={current.id}
        onPick={setPicked}
        onMore={more ? showMore : undefined}
        busy={busy}
      />
      <SnapshotDetail
        snapshot={shown}
        snapshots={items}
        current={current}
        place={place}
        env={env}
        people={people}
        ownKey={!project.managed}
        onDone={() => setPicked(null)}
      />
    </div>
  );
}

function Waiting() {
  const project = useProjectOrNull();
  const search = Route.useSearch();
  if (!project) return null;
  const place = placeOf(project, search);
  if (!place.env) return null;
  return (
    <HistoryTools
      {...place}
      search={search}
      environments={project.environments}
      hasSecrets={project.secrets}
      onChange={() => {}}
    />
  );
}
