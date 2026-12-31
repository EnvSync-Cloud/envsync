import { useNavigate, useSearch } from "@tanstack/react-router";
import { type FocusEvent, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Status, Time } from "@/components/ui/marks";
import { Page, Panel } from "@/components/ui/page";
import { Segments } from "@/components/ui/pick";
import { Empty } from "@/components/ui/states";
import type { Colleague } from "@/data/projects.functions";
import type { AgentChange } from "@/data/requests.functions";
import type { Project } from "@/data/session.functions";
import { count } from "@/lib/format";
import { useHotkey } from "@/lib/hotkeys";
import { type ChangeRequest, isWaiting } from "@/lib/requests";
import { texts } from "@/lib/search";
import { useNarrow } from "@/lib/use-narrow";
import { useAccess, useShell } from "@/lib/use-shell";

import { AgentChanges } from "./agent-changes";
import { CreateRequest, type SnapshotStart } from "./create-request";
import { RequestDetail } from "./request-detail";

type RequestsSearch = Partial<Record<"request" | "env" | "kind" | "key" | "snapshot", string>> & { create?: true };

/** `create` can come with a snapshot to bring back. */
export const requestsSearch = (search: Record<string, unknown>): RequestsSearch => ({
  ...texts("request", "env", "kind", "key", "snapshot")(search),
  ...(search.create ? { create: true } : {}),
});

function startOf({ env, kind, key, snapshot }: RequestsSearch): SnapshotStart | null {
  if (!env || !snapshot) return null;
  return { env, snapshot, key, kind: kind === "secrets" ? "secrets" : "variables" };
}

type Filter = "waiting" | "done" | "all" | "agents";

type RequestsPageProps = {
  requests: ChangeRequest[];
  people: Colleague[];
  /** Missing on the page with every project. */
  project?: Project;
  /** Null where agents can't ask for secrets. */
  agentChanges?: AgentChange[] | null;
};

export function RequestsPage({ requests, people, project, agentChanges = null }: RequestsPageProps) {
  const { projects } = useShell();
  const can = useAccess();
  const narrow = useNarrow();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as RequestsSearch;
  const [filter, setFilter] = useState<Filter | null>(null);
  const [creating, setCreating] = useState<{ start: SnapshotStart | null } | null>(null);

  const picked = requests.find((request) => request.id === search.request);
  const pick = (id?: string) =>
    void navigate({ to: ".", search: (id ? { request: id } : {}) as never, replace: true });
  const first = project ?? projects[0];
  const creates = can.requests && !!first;
  const create = () => creates && setCreating({ start: null });
  useHotkey("c", create);
  // Leaving this in the address would open the dialog again on the way back.
  useEffect(() => {
    if (!search.create) return;
    if (creates) setCreating({ start: startOf(search) });
    pick();
  }, [search.create]);

  const show = filter ?? (picked && !isWaiting(picked) ? "done" : "waiting");
  const waiting = requests.filter(isWaiting).length;
  // The open one stays after a decision moves it to the other list.
  const listed = requests.filter(
    (request) => show === "all" || request === picked || isWaiting(request) === (show === "waiting"),
  );
  const open = picked ?? (narrow ? undefined : listed[0]);
  const title = project ? "Approvals" : "Change Requests";

  const where = ({ projectId, envId, fromId, changes, kind }: ChangeRequest) => {
    const home = projects.find((one) => one.id === projectId);
    const nameOf = (id: string | null) => home?.environments.find((env) => env.id === id)?.name;
    const what = () => {
      if (kind === "certificate") return "a certificate";
      // A promotion lists every key, also the ones that stay the same.
      return kind === "promotion" ? `from ${nameOf(fromId) ?? "a deleted environment"}` : count(changes, "change");
    };
    return [!project && home?.name, nameOf(envId) ?? "Deleted environment", what()].filter(Boolean).join(", ");
  };
  const columns: GridColumn<ChangeRequest>[] = [
    { id: "status", label: "", width: "16px", phone: "side", cell: ({ status }) => <Status status={status} /> },
    {
      id: "title",
      label: "Request",
      width: "minmax(0, 1fr)",
      phone: "title",
      cell: (request) => (
        <span className="two">
          <span title={request.title}>{request.title}</span>
          <small>{where(request)}</small>
        </span>
      ),
    },
    {
      id: "at",
      label: "Asked",
      width: "auto",
      align: "end",
      cell: ({ at }) => (
        <small>
          <Time at={at} />
        </small>
      ),
    },
  ];
  /** Moving through the list with the keyboard shows each request on the way. */
  const follow = (event: FocusEvent) => {
    const row = event.target.getAttribute("data-row");
    if (!narrow && row && row !== open?.id) pick(row);
  };

  const detail = open && (
    <RequestDetail
      key={open.id}
      request={open}
      people={people}
      inProject={!!project}
      onAct={() => {
        setFilter(show);
        if (open !== picked) pick(open.id);
      }}
    />
  );
  const empty = () => {
    const titles = { waiting: "Nothing is waiting", done: "Nothing decided yet", all: "No requests yet", agents: "" };
    const guarded = project?.environments.some((env) => env.isProtected);
    return (
      <Empty
        sketch="requests"
        title={titles[show]}
        action={
          creates ? (
            <Button look="main" icon="Plus" onClick={create}>
              Create request
            </Button>
          ) : (
            !project && <Button onClick={() => navigate({ to: "/projects" })}>See projects</Button>
          )
        }
      >
        {!project
          ? "Requests from every project show up here."
          : guarded
            ? "A change to a protected environment waits here until someone approves it."
            : "Mark an environment as protected and every change to it waits here for approval."}
      </Empty>
    );
  };
  const content = () => {
    if (show === "agents") return <AgentChanges changes={agentChanges ?? []} />;
    if (!listed.length) return empty();
    return (
      <div className="split" onFocus={follow}>
        <Grid
          label="Requests"
          // Tailwind's own `grid` class turns this list into one, which would stretch its rows.
          className="request-list content-start"
          head={false}
          rows={listed}
          id={(request) => request.id}
          nameOf={(request) => request.title}
          columns={columns}
          current={open?.id}
          onOpen={(request) => pick(request.id)}
        />
        {narrow ? (
          <Panel open={!!detail} onClose={() => pick()} name="Request" title="Request">
            {detail}
          </Panel>
        ) : (
          <div className="split-detail">{detail}</div>
        )}
      </div>
    );
  };

  return (
    <Page
      title={title}
      count={waiting || undefined}
      allowed={can.requests}
      needs={
        can.edit
          ? "Your plan doesn't include change requests."
          : "Change requests are for people who can edit. Ask an Org Admin to change your role."
      }
      fill={!narrow && show !== "agents"}
      actions={
        creates && (
          <Button icon="Plus" keys="c" onClick={create}>
            Create request
          </Button>
        )
      }
      tools={
        (requests.length > 0 || !!agentChanges?.length) && (
          <Segments
            label="Show"
            value={show}
            onPick={(next) => {
              setFilter(next);
              pick();
            }}
            options={[
              { value: "waiting", label: "Waiting", count: waiting },
              { value: "done", label: "Decided", count: requests.length - waiting },
              { value: "all", label: "All" },
              ...(agentChanges
                ? [
                    {
                      value: "agents" as const,
                      label: narrow ? "Agents" : "Agent secret changes",
                      count: agentChanges.filter((change) => change.waiting).length,
                    },
                  ]
                : []),
            ]}
          />
        )
      }
    >
      {content()}
      {first && (
        <CreateRequest
          open={!!creating}
          onClose={() => setCreating(null)}
          project={first}
          choose={!project}
          start={creating?.start ?? null}
          onDone={(id) => {
            setFilter("waiting");
            pick(id);
          }}
        />
      )}
    </Page>
  );
}
