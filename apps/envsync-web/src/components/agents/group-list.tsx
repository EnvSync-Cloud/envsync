import { PlaceName, usePlaceOptions } from "@/components/brand/place-name";
import { ServiceMark } from "@/components/brand/service-mark";
import { Button } from "@/components/ui/button";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Badge } from "@/components/ui/marks";
import { QuickForm } from "@/components/ui/quick-form";
import { Empty } from "@/components/ui/states";
import { createGroup, type Group, type Running } from "@/data/agents.functions";
import { count } from "@/lib/format";
import { useAct, useShell } from "@/lib/use-shell";

import { isUsable, runningWith, stepsLeft } from "./setup";

const MARKS = 5;

type ListProps = { groups: Group[]; running: Running[]; onOpen: (name: string) => void; onAdd: () => void };

export function GroupList({ groups, running, onOpen, onAdd }: ListProps) {
  const { projects } = useShell();
  const columns: GridColumn<Group>[] = [
    {
      id: "name",
      label: "Group",
      width: "minmax(180px, 1.4fr)",
      phone: "title",
      sort: (a, b) => a.name.localeCompare(b.name),
      cell: ({ name }) => (
        <span className="cut" title={name}>
          {name}
        </span>
      ),
    },
    {
      id: "with",
      label: "Can reach",
      width: "minmax(150px, 0.9fr)",
      cell: ({ connectors }) => <Reach connectors={connectors} />,
    },
    {
      id: "where",
      label: "Project",
      width: "minmax(170px, 1fr)",
      phone: "meta",
      cell: ({ project, env }) =>
        project && env ? (
          <PlaceName project={project} env={env} both />
        ) : (
          <span className="dim">{projects.find((one) => one.id === project)?.name ?? "None yet"}</span>
        ),
    },
    {
      id: "state",
      label: "Status",
      width: "minmax(130px, 170px)",
      align: "end",
      phone: "side",
      cell: (group) => <GroupState group={group} running={runningWith(running, group)} />,
    },
  ];
  return (
    <Grid
      label="Access Groups"
      className="tokens"
      rows={groups}
      id={(group) => group.id}
      nameOf={(group) => group.name}
      columns={columns}
      onOpen={(group) => onOpen(group.name)}
      empty={
        <Empty
          sketch="cards"
          title="No Access Groups yet"
          action={
            <Button look="main" icon="Plus" onClick={onAdd}>
              Create Access Group
            </Button>
          }
        >
          A group is what one kind of agent may use, like GitHub and Linear for one project. An agent started with
          it reaches nothing else.
        </Empty>
      }
    />
  );
}

function Reach({ connectors }: Pick<Group, "connectors">) {
  if (!connectors.length) return <span className="dim">Nothing yet</span>;
  const names = connectors.map(({ name }) => name).join(", ");
  return (
    <span className="marks" title={names}>
      {connectors.slice(0, MARKS).map(({ id, name, brand }) => (
        <ServiceMark key={id} name={name} brand={brand} />
      ))}
      {connectors.length > MARKS && <small>+{connectors.length - MARKS}</small>}
      <span className="sr-only">{names}</span>
    </span>
  );
}

function GroupState({ group, running }: { group: Group; running: Running[] }) {
  const waiting = running.filter((one) => one.waiting).length;
  if (waiting) {
    return <Badge tone="warn">{waiting === 1 ? "1 agent waits for you" : `${waiting} agents wait for you`}</Badge>;
  }
  if (!isUsable(group)) return <Badge tone="warn">{stepsLeft(group)[0]?.words}</Badge>;
  if (running.length) return <Badge tone="good">{count(running.length, "agent")} running</Badge>;
  return <Badge>Ready</Badge>;
}

type CreateProps = { open: boolean; onClose: () => void; groups: Group[]; onMade: (name: string) => void };

const NAME_LENGTH = 80;

export function CreateGroup({ open, onClose, groups, onMade }: CreateProps) {
  const { projects } = useShell();
  const places = usePlaceOptions();
  const act = useAct();
  const problemOf = (typed: string) => {
    const name = typed.trim();
    if (!name) return "Give it a name, like Coding agents.";
    if (name.length > NAME_LENGTH) return `Use ${NAME_LENGTH} characters or fewer.`;
    const taken = groups.some((one) => one.name.toLowerCase() === name.toLowerCase());
    return taken && "Another group has this name. Try a different one.";
  };
  return (
    <QuickForm
      open={open}
      onClose={onClose}
      title="Create Access Group"
      note="Name it after the job. Next, you attach what its agents may use."
      submit="Create group"
      start={() => ({
        name: "",
        project: projects[0]?.id ?? "",
        env: projects[0]?.environments[0]?.id ?? "",
      })}
      fields={[
        {
          id: "name",
          label: "Name",
          placeholder: "Coding agents",
          hint: "The name can't change later, because people type it to start an agent.",
          check: ({ name }) => problemOf(name),
        },
        {
          id: "project",
          label: "Project",
          as: "pick",
          half: true,
          options: places.projects,
          then: (project) => ({ env: places.environments(project)[0]?.value ?? "" }),
        },
        {
          id: "env",
          label: "Environment",
          as: "pick",
          half: true,
          options: ({ project }) => places.environments(project),
        },
      ]}
      onSave={async ({ name, project, env }) => {
        const made = await act(() => createGroup({ data: { name: name.trim(), project, env } }), {
          done: `${name.trim()} is made`,
          description: "Now attach what its agents may use.",
        });
        if (made === false) return false;
        onMade(name.trim());
      }}
    />
  );
}
