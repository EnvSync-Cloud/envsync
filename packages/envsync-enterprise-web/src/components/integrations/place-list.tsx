import type { ReactNode } from "react";

import { Grid, type GridColumn } from "@shell/components/ui/grid";
import { Badge, Time } from "@shell/components/ui/marks";
import { Menu } from "@shell/components/ui/menu";
import { formatNumber } from "@shell/lib/format";

import { EnvName } from "../common/env-name";
import { type Place, placeName, type Send, whereTo } from "./places";
import { ServiceMark } from "./service-mark";
import { serviceName } from "./services";

type PlaceListProps = {
  projectId: string;
  places: Place[];
  sends: Send[];
  /** How many keys an environment has, or null when that isn't known. */
  keysIn: (envId: string) => number | null;
  isSending: (service: string) => boolean;
  /** Without these the list can only be read. */
  acts?: { send: (place: Place) => void; pause: (place: Place) => void; edit: (place: Place) => void };
  empty: ReactNode;
};

export function PlaceList({ projectId, places, sends, keysIn, isSending, acts, empty }: PlaceListProps) {
  const lastSend = (place: Place) =>
    sends.find(
      (send) =>
        send.service === place.service &&
        (send.places.length === 0 || send.places.some((one) => one.id === place.id)),
    );

  const columns: GridColumn<Place>[] = [
    {
      id: "from",
      label: "From",
      width: "minmax(120px, 0.8fr)",
      phone: "meta",
      cell: (place) => <EnvName projectId={projectId} envId={place.env} />,
    },
    {
      id: "to",
      label: "To",
      width: "minmax(200px, 1.6fr)",
      phone: "title",
      cell: ({ service, target, remote }) => (
        <>
          <ServiceMark id={service} name={serviceName(service)} />
          <span className="two">
            <span title={target}>{target}</span>
            <small>{whereTo(service, remote)}</small>
          </span>
        </>
      ),
    },
    {
      id: "keys",
      label: "Keys",
      width: "70px",
      cell: (place) => {
        const keys = keysIn(place.env);
        return <span className="dim num">{keys === null ? "Hidden" : formatNumber(keys)}</span>;
      },
    },
    {
      id: "when",
      label: "Status",
      width: "90px",
      cell: ({ on }) => <Badge tone={on ? "good" : "plain"}>{on ? "On" : "Paused"}</Badge>,
    },
    {
      id: "last",
      label: "Last send",
      width: "130px",
      phone: "side",
      cell: (place) => {
        const last = lastSend(place);
        if ((place.on && isSending(place.service)) || last?.state === "running") {
          return (
            <span className="busy-text">
              <i className="spin" aria-hidden="true" />
              Sending
            </span>
          );
        }
        if (!last) return <span className="dim">Never</span>;
        return last.state === "failed" ? (
          <Badge tone="bad">Failed</Badge>
        ) : (
          <Badge tone="good">
            <Time at={last.at} />
          </Badge>
        );
      },
    },
  ];
  if (acts) {
    columns.push({
      id: "acts",
      label: "",
      width: "34px",
      align: "end",
      phone: "side",
      cell: (place) => {
        const together = places.filter((one) => one.on && one.service === place.service).length;
        return (
          <Menu
            label={`More for ${placeName(place)}`}
            acts={[
              {
                label: together > 1 ? `Send all ${together} on ${serviceName(place.service)}` : "Send now",
                icon: "Sync",
                disabled: !place.on || isSending(place.service),
                run: () => acts.send(place),
              },
              {
                label: place.on ? "Pause" : "Resume",
                icon: place.on ? "Hide" : "Show",
                run: () => acts.pause(place),
              },
              { label: "Edit", icon: "Edit", run: () => acts.edit(place) },
            ]}
          />
        );
      },
    });
  }

  return (
    <Grid
      label="Places"
      className="tokens"
      rows={places}
      id={(place) => place.id}
      nameOf={(place) => place.target}
      columns={columns}
      onOpen={acts?.edit}
      empty={empty}
    />
  );
}
