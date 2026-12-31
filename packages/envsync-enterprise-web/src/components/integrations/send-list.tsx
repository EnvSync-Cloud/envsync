import type { ReactNode } from "react";

import { Grid, type GridColumn } from "@shell/components/ui/grid";
import { Icon } from "@shell/components/ui/icon";
import { Badge, Person, Time } from "@shell/components/ui/marks";
import type { Colleague } from "@shell/data/projects.functions";
import { useShell } from "@shell/lib/use-shell";

import { EnvName } from "../common/env-name";
import { type Send, sendDetail, sendTitle, whatHappened } from "./places";
import { ServiceMark } from "./service-mark";
import { serviceName } from "./services";

type SendListProps = {
  sends: Send[];
  people: Colleague[];
  openId: string | null;
  onOpen: (id: string) => void;
  empty: ReactNode;
  /** For the list of every project, which also says where each send came from. */
  everywhere?: boolean;
};

const STATES = {
  done: { icon: "Approved", label: "Done", badge: "Worked" },
  failed: { icon: "Denied", label: "Failed", badge: "Failed" },
} as const;

export function SendList({ sends, people, openId, onOpen, empty, everywhere }: SendListProps) {
  const { projects } = useShell();
  const projectNames = Object.fromEntries(projects.map(({ id, name }) => [id, name]));
  const to: GridColumn<Send> = {
    id: "to",
    label: "To",
    width: everywhere ? "minmax(170px, 1.4fr)" : "minmax(180px, 1.4fr)",
    phone: "title",
    cell: (send) => (
      <>
        {everywhere && <ServiceMark id={send.service} name={serviceName(send.service)} />}
        <span className="two">
          <span title={sendTitle(send)}>{sendTitle(send)}</span>
          <small>{sendDetail(send)}</small>
        </span>
      </>
    ),
  };
  const by: GridColumn<Send> = {
    id: "by",
    label: "Started by",
    width: everywhere ? "minmax(100px, 0.7fr)" : "minmax(120px, 0.8fr)",
    cell: (send) => <Person user={people.find((one) => one.id === send.by)} />,
  };
  const at: GridColumn<Send> = {
    id: "at",
    label: "When",
    width: everywhere ? "84px" : "100px",
    cell: (send) => (
      <span className="dim">
        <Time at={send.at} />
      </span>
    ),
  };

  const columns: GridColumn<Send>[] = everywhere
    ? [
        to,
        {
          id: "from",
          label: "From",
          width: "minmax(140px, 1.1fr)",
          phone: "meta",
          cell: ({ projectId, places: [first, ...more] }) => (
            <>
              {first ? (
                <EnvName projectId={projectId ?? ""} envId={first.env} both />
              ) : (
                <span className="dim cut">{projectId ? (projectNames[projectId] ?? "A deleted project") : "Every project"}</span>
              )}
              {more.length > 0 && <span className="dim">+{more.length}</span>}
            </>
          ),
        },
        {
          id: "what",
          label: "What happened",
          width: "minmax(100px, 0.8fr)",
          cell: (send) => <span className="cut dim">{send.error ?? whatHappened(send)}</span>,
        },
        by,
        at,
        {
          id: "state",
          label: "Status",
          width: "76px",
          phone: "side",
          cell: ({ state }) =>
            state === "running" ? (
              <span className="busy-text">
                <i className="spin" aria-hidden="true" />
                Running
              </span>
            ) : (
              <Badge tone={state === "failed" ? "bad" : "good"}>{STATES[state].badge}</Badge>
            ),
        },
      ]
    : [
        {
          id: "state",
          label: "",
          width: "30px",
          phone: "side",
          cell: ({ state }) =>
            state === "running" ? (
              <i className="spin" aria-label="Sending" role="img" />
            ) : (
              <span className={state === "failed" ? "bad-text" : "dim"}>
                <Icon name={STATES[state].icon} aria-hidden={false} role="img" aria-label={STATES[state].label} />
              </span>
            ),
        },
        to,
        {
          id: "what",
          label: "What happened",
          width: "minmax(140px, 1fr)",
          phone: "meta",
          cell: (send) => (
            <span className={send.state === "failed" ? "bad-text cut" : "cut dim"}>{whatHappened(send)}</span>
          ),
        },
        by,
        at,
      ];

  return (
    <Grid
      label="Sends"
      className={everywhere ? "tokens" : undefined}
      rows={sends}
      id={(send) => send.id}
      nameOf={sendTitle}
      columns={columns}
      current={openId}
      onOpen={(send) => onOpen(send.id)}
      empty={empty}
    />
  );
}
