import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@shell/components/ui/button";
import { Grid, type GridColumn } from "@shell/components/ui/grid";
import { Badge, Time } from "@shell/components/ui/marks";
import { Menu } from "@shell/components/ui/menu";
import { Page, Panel } from "@shell/components/ui/page";
import { Empty, Note } from "@shell/components/ui/states";
import { loadPeople } from "@shell/data/projects.functions";
import { useHotkey } from "@shell/lib/hotkeys";
import { useAccess, useProject } from "@shell/lib/use-shell";

import { EnvName } from "../../../components/common/env-name";
import { RotationDetails } from "../../../components/rotation/rotation-details";
import { engineName, howOften, isLate, nextInWords, type Rotation } from "../../../components/rotation/rotations";
import { Rotating, useRotations } from "../../../components/rotation/use-rotations";
import { loadRotations } from "../../../data/rotation.functions";

export const Route = createFileRoute("/_app/projects/$projectId/rotation")({
  staticData: { title: "Rotation" },
  loader: async ({ params: { projectId } }) => {
    const [rotations, people] = await Promise.all([loadRotations({ data: { projectId } }), loadPeople()]);
    return { ...rotations, people };
  },
  component: ProjectRotation,
});

function ProjectRotation() {
  const project = useProject();
  const { people, ...loaded } = Route.useLoaderData();
  const { rotations } = loaded;
  const can = useAccess();
  const [openId, setOpenId] = useState<string | null>(null);
  const tools = useRotations(loaded, [project]);
  const included = can.has("rotation");
  const canEdit = can.projects && can.edit;
  // The old value can only be stopped by opening it, which needs the project's key.
  const canAdd = canEdit && included && project.secrets && project.managed;
  useHotkey("c", () => canAdd && tools.add());

  const open = rotations.find(({ id }) => id === openId);
  const menu = (rotation: Rotation) => (
    <Menu
      label={`More for ${rotation.key}`}
      acts={[
        rotation.on && { label: "Rotate now", icon: "Rotate key", run: () => tools.rotate(rotation) },
        {
          label: rotation.on ? "Pause" : "Resume",
          icon: rotation.on ? "Hide" : "Show",
          run: () => void tools.pause(rotation),
        },
        { label: "Edit", icon: "Edit", run: () => tools.edit(rotation) },
        { label: "Stop rotating", icon: "Trash", danger: true, line: true, run: () => tools.stop(rotation) },
      ]}
    />
  );

  const columns: GridColumn<Rotation>[] = [
    {
      id: "key",
      label: "Secret",
      width: "minmax(190px, 1.4fr)",
      phone: "title",
      cell: ({ key, engine }) => (
        <span className="two">
          <code title={key}>{key}</code>
          <small>{engineName(engine)}</small>
        </span>
      ),
    },
    {
      id: "env",
      label: "Environment",
      width: "minmax(130px, 0.8fr)",
      phone: "meta",
      cell: ({ env }) => <EnvName projectId={project.id} envId={env} />,
    },
    {
      id: "every",
      label: "How often",
      width: "120px",
      cell: ({ schedule }) => <span className="dim">{howOften(schedule)}</span>,
    },
    {
      id: "next",
      label: "Next",
      width: "100px",
      cell: (rotation) => <span className="dim">{nextInWords(rotation)}</span>,
    },
    {
      id: "state",
      label: "Last time",
      width: "110px",
      phone: "side",
      cell: (rotation) => {
        if (tools.busyId === rotation.id) return <Rotating />;
        if (isLate(rotation)) return <Badge tone="bad">Late</Badge>;
        return rotation.lastAt ? (
          <Badge tone="good">
            <Time at={rotation.lastAt} />
          </Badge>
        ) : (
          <Badge>Not yet</Badge>
        );
      },
    },
    ...(canEdit
      ? [{ id: "acts", label: "", width: "34px", align: "end", phone: "side", cell: menu } satisfies GridColumn<Rotation>]
      : []),
  ];

  const add = (keys?: string) =>
    canAdd && (
      <Button look="main" icon="Plus" keys={keys} onClick={tools.add}>
        Rotate a secret
      </Button>
    );

  return (
    <Page
      title="Rotation"
      count={rotations.length}
      allowed={can.view && included && project.secrets}
      needs={
        !included
          ? "Your plan doesn't include rotation."
          : project.secrets
            ? "You need access to this project's secrets."
            : "This project doesn't keep secrets, so there is nothing to rotate."
      }
      actions={add("c")}
      side={
        <Panel
          open={!!open}
          onClose={() => setOpenId(null)}
          name={open?.key ?? ""}
          title={<code>{open?.key}</code>}
          actions={open && canEdit && menu(open)}
        >
          {open && <RotationDetails rotation={open} people={people} tools={canEdit ? tools : undefined} />}
        </Panel>
      }
    >
      {!project.managed && (
        <div className="strip setup">
          <Note icon="Lock" tone="warn">
            Only you hold this project's key, so EnvSync can't open an old value to stop it. New rotations are off here.
          </Note>
        </div>
      )}
      <Grid
        label="Rotations"
        className="tokens"
        rows={rotations}
        id={({ id }) => id}
        nameOf={({ key }) => key}
        columns={columns}
        current={openId}
        onOpen={({ id }) => setOpenId(id)}
        empty={
          <Empty sketch="history" title="No secret rotates by itself yet" action={add()}>
            Pick a database password or an AWS key. EnvSync makes a new one on a schedule and keeps the old one working
            while your apps catch up. Protected environments can't rotate.
          </Empty>
        }
      />
      {tools.dialogs}
    </Page>
  );
}
