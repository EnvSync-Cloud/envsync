import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@shell/components/ui/button";
import { Choice } from "@shell/components/ui/check";
import { Grid, type GridColumn } from "@shell/components/ui/grid";
import { Badge } from "@shell/components/ui/marks";
import { Menu } from "@shell/components/ui/menu";
import { Page, Panel } from "@shell/components/ui/page";
import { Empty } from "@shell/components/ui/states";
import { loadPeople } from "@shell/data/projects.functions";
import { useAccess, useShell } from "@shell/lib/use-shell";

import { EnvName } from "../../components/common/env-name";
import { ServiceMark } from "../../components/integrations/service-mark";
import { RotationDetails } from "../../components/rotation/rotation-details";
import { engineName, howOften, isLate, nextInWords, type Rotation } from "../../components/rotation/rotations";
import { Rotating, useRotations } from "../../components/rotation/use-rotations";
import { loadRotations } from "../../data/rotation.functions";

const NOTE =
  "Every secret EnvSync changes by itself, in all projects.";

export const Route = createFileRoute("/_app/settings/rotation")({
  staticData: { title: "Rotation", note: NOTE },
  loader: async () => {
    const [rotations, people] = await Promise.all([loadRotations({ data: {} }), loadPeople()]);
    return { ...rotations, people };
  },
  component: AllRotations,
});

function AllRotations() {
  const { people, ...loaded } = Route.useLoaderData();
  const { projects } = useShell();
  const can = useAccess();
  const [openId, setOpenId] = useState<string | null>(null);
  const usable = projects.filter((project) => project.secrets && project.managed);
  const tools = useRotations(loaded, usable);
  const included = can.has("rotation");

  const projectName = ({ projectId }: Rotation) => projects.find(({ id }) => id === projectId)?.name ?? "A deleted project";
  const rotations = loaded.rotations.toSorted((a, b) => projectName(a).localeCompare(projectName(b)));
  const open = rotations.find(({ id }) => id === openId);

  const menu = (rotation: Rotation) => (
    <Menu
      label={`More for ${rotation.key} in ${projectName(rotation)}`}
      acts={[
        rotation.on && { label: "Rotate now", icon: "Rotate key", run: () => tools.rotate(rotation) },
        { label: "Edit", icon: "Edit", run: () => tools.edit(rotation) },
        { label: "Delete", icon: "Trash", danger: true, line: true, run: () => tools.stop(rotation) },
      ]}
    />
  );

  const columns: GridColumn<Rotation>[] = [
    {
      id: "key",
      label: "Secret",
      width: "minmax(200px, 1.4fr)",
      phone: "title",
      cell: ({ key, engine }) => (
        <>
          <ServiceMark id={engine === "aws-iam" ? "aws-secrets-manager" : engine} name={engineName(engine)} />
          <span className="two">
            <code className="cut" title={key}>
              {key}
            </code>
            <small>{engineName(engine)}</small>
          </span>
        </>
      ),
    },
    {
      id: "place",
      label: "Project and environment",
      width: "minmax(180px, 1.1fr)",
      phone: "meta",
      cell: ({ projectId, env }) => <EnvName projectId={projectId} envId={env} both />,
    },
    {
      id: "every",
      label: "Schedule",
      width: "120px",
      cell: ({ schedule }) => <span className="dim">{howOften(schedule)}</span>,
    },
    {
      id: "next",
      label: "Next run",
      width: "100px",
      cell: (rotation) => {
        if (tools.busyId === rotation.id) return <Rotating />;
        return isLate(rotation) ? <Badge tone="bad">Late</Badge> : <span className="dim">{nextInWords(rotation)}</span>;
      },
    },
    {
      id: "on",
      label: "On",
      width: "52px",
      phone: "side",
      cell: (rotation) => (
        <Choice
          as="switch"
          checked={rotation.on}
          onChange={() => void tools.pause(rotation)}
          label={
            <span className="sr-only">
              Rotate {rotation.key} in {projectName(rotation)}
            </span>
          }
        />
      ),
    },
    { id: "acts", label: "", width: "34px", align: "end", phone: "side", cell: menu },
  ];

  const add = usable.length > 0 && (
    <Button look="main" icon="Plus" onClick={tools.add}>
      Rotate a secret
    </Button>
  );

  return (
    <Page
      title="Rotation"
      count={rotations.length}
      allowed={can.admin && included}
      needs={
        included
          ? "Rotation for every project is for Org Admins. A project's own page shows its rotations."
          : "Your plan doesn't include rotation."
      }
      note={NOTE}
      actions={add}
      side={
        <Panel
          open={!!open}
          onClose={() => setOpenId(null)}
          name={open?.key ?? ""}
          title={<code>{open?.key}</code>}
          actions={open && menu(open)}
        >
          {open && <RotationDetails rotation={open} people={people} tools={tools} both />}
        </Panel>
      }
    >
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
          <Empty sketch="history" title="No secret rotates by itself yet" action={add}>
            {usable.length
              ? "Pick a database password or an AWS key. EnvSync makes a new one on a schedule."
              : "Create a project with secrets first. Then its database passwords and AWS keys can rotate."}
          </Empty>
        }
      />
      {tools.dialogs}
    </Page>
  );
}
