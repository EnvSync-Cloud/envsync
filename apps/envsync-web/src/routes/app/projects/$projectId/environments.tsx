import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { EnvironmentDialog } from "@/components/projects/environment-dialog";
import { Button } from "@/components/ui/button";
import { useAsk } from "@/components/ui/dialog";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Badge, EnvMark } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { Page } from "@/components/ui/page";
import { briefOf, deleteEnvironment, loadKeyCounts } from "@/data/projects.functions";
import type { Environment } from "@/data/session.functions";
import { count, formatNumber } from "@/lib/format";
import { projectPath } from "@/lib/nav";
import { createSearch, useCreateDialog } from "@/lib/search";
import { useAccess, useAct, useProject } from "@/lib/use-shell";

export const Route = createFileRoute("/_app/projects/$projectId/environments")({
  staticData: { title: "Environments" },
  validateSearch: createSearch,
  loader: async ({ parentMatchPromise }) => {
    const project = (await parentMatchPromise).loaderData!;
    return loadKeyCounts({ data: briefOf(project) });
  },
  component: Environments,
});

function Environments() {
  const project = useProject();
  const counts = Route.useLoaderData();
  const can = useAccess();
  const act = useAct();
  const navigate = useNavigate();
  const [creating, setCreating] = useCreateDialog(can.projects);
  const [editing, setEditing] = useState<Environment | null>(null);
  const [ask, question] = useAsk();

  const open = (env: Environment) =>
    navigate({
      to: projectPath(project.id, project.secrets ? "secrets" : "variables"),
      search: { env: env.id } as never,
    });

  const remove = (env: Environment) => {
    const { secrets, variables } = counts[env.id] ?? {};
    const known = secrets != null && variables != null;
    const next = env.isDefault ? project.environments.find((one) => one.id !== env.id) : undefined;
    ask({
      title: `Delete ${env.name}?`,
      action: "Delete environment",
      typed: env.name,
      body: `This removes ${known ? count(secrets + variables, "key") : "its keys"} and their history. This cannot be undone.`,
      run: async () =>
        (await act(() => deleteEnvironment({ data: { id: env.id, next } }), {
          done: `${env.name} deleted`,
        })) !== false,
    });
  };

  const size = (value: number | null | undefined) =>
    value == null ? <span className="dim">Hidden</span> : <span className="num">{formatNumber(value)}</span>;

  const columns: GridColumn<Environment>[] = [
    {
      id: "name",
      label: "Name",
      width: "minmax(180px, 1.4fr)",
      phone: "title",
      cell: (env) => (
        <span className="env-name">
          <EnvMark color={env.color} closed={env.isProtected} />
          <span>{env.name}</span>
        </span>
      ),
    },
    {
      id: "variables",
      label: "Variables",
      width: "90px",
      align: "end",
      cell: (env) => size(counts[env.id]?.variables),
    },
    ...(project.secrets
      ? [
          {
            id: "secrets",
            label: "Secrets",
            width: "90px",
            align: "end" as const,
            cell: (env: Environment) => size(counts[env.id]?.secrets),
          },
        ]
      : []),
    {
      id: "policy",
      label: "Changes",
      width: "minmax(170px, 1fr)",
      phone: "meta",
      cell: (env) => (
        <span className="dim">{env.isProtected ? "Someone approves first" : "Apply right away"}</span>
      ),
    },
    {
      id: "status",
      label: "Status",
      width: "170px",
      cell: (env) => (
        <span className="badges">
          {env.isDefault && <Badge>Default</Badge>}
          {env.isProtected && <Badge tone="good">Protected</Badge>}
          {!env.isDefault && !env.isProtected && <Badge>Standard</Badge>}
        </span>
      ),
    },
    {
      id: "acts",
      label: "",
      width: "34px",
      align: "end",
      phone: "side",
      cell: (env) => (
        <Menu
          label={`More for ${env.name}`}
          acts={[
            {
              label: project.secrets ? "Open secrets and variables" : "Open variables",
              icon: "Variable",
              run: () => open(env),
            },
            can.projects && { label: "Edit", icon: "Edit", line: true, run: () => setEditing(env) },
            can.projects && {
              label: "Delete",
              icon: "Trash",
              danger: true,
              disabled: project.environments.length === 1,
              run: () => remove(env),
            },
          ]}
        />
      ),
    },
  ];

  return (
    <Page
      title="Environments"
      count={project.environments.length}
      allowed={can.view}
      note={!can.projects && "Only Org Admins add, change or delete environments."}
      actions={
        can.projects && (
          <Button look="main" icon="Plus" onClick={() => setCreating(true)}>
            New environment
          </Button>
        )
      }
    >
      <Grid
        label="Environments"
        rows={project.environments}
        id={(env) => env.id}
        nameOf={(env) => env.name}
        columns={columns}
        onOpen={(env) => (can.projects ? setEditing(env) : open(env))}
      />
      <EnvironmentDialog
        open={creating || editing !== null}
        editing={editing}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
      />
      {question}
    </Page>
  );
}
