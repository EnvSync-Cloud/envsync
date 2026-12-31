import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import type { useAsk } from "@/components/ui/dialog";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Badge } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { Panel } from "@/components/ui/page";
import { Empty, Facts } from "@/components/ui/states";
import { deletePolicy, type Policy, type ProvidersPage, switchPolicy } from "@/data/ai-providers.functions";
import { useAct } from "@/lib/use-shell";

import { audienceOf, limitsOf } from "./words";

const State = ({ on }: { on: boolean }) => <Badge tone={on ? "good" : "plain"}>{on ? "On" : "Off"}</Badge>;
const providerOf = (page: ProvidersPage, { provider }: Policy) =>
  page.providers.find(({ id }) => id === provider)?.name ?? "A deleted provider";

type ListProps = { page: ProvidersPage; open: string | undefined; onOpen: (id: string) => void; onAdd?: () => void };

export function PolicyList({ page, open, onOpen, onAdd }: ListProps) {
  const cut = (text: string): ReactNode => (
    <span className="cut dim" title={text}>
      {text}
    </span>
  );
  const columns: GridColumn<Policy>[] = [
    {
      id: "name",
      label: "Policy",
      width: "minmax(180px, 1.2fr)",
      phone: "title",
      cell: (policy) => {
        const audience = audienceOf(policy, page.roles, page.agents);
        return (
          <span className="two">
            <span title={policy.name}>{policy.name}</span>
            <small title={audience}>
              {audience}, on {providerOf(page, policy)}
            </small>
          </span>
        );
      },
    },
    {
      id: "limits",
      label: "Limit",
      width: "minmax(190px, 1.2fr)",
      phone: "meta",
      cell: (policy) => cut(limitsOf(policy) || "No limit"),
    },
    {
      id: "models",
      label: "Models",
      width: "minmax(90px, 0.6fr)",
      cell: ({ models }) => cut(models.join(", ") || "All of them"),
    },
    { id: "on", label: "Status", width: "70px", align: "end", phone: "side", cell: ({ on }) => <State on={on} /> },
  ];
  return (
    <Grid
      label="Policies"
      className="tokens"
      rows={page.policies}
      id={({ id }) => id}
      nameOf={({ name }) => name}
      columns={columns}
      current={open}
      onOpen={({ id }) => onOpen(id)}
      empty={
        <Empty
          sketch="requests"
          title="No policies yet"
          action={onAdd && <Button onClick={onAdd}>Add the first one</Button>}
        >
          A policy says who may use which models from code, and how much they may spend.
        </Empty>
      }
    />
  );
}

type PanelProps = {
  policy: Policy;
  page: ProvidersPage;
  canEdit: boolean;
  ask: ReturnType<typeof useAsk>[0];
  onClose: () => void;
  onEdit: () => void;
};

const PERSONAL = { off: "Not checked", redact: "Blanked out", block: "Call refused" };

export function PolicyPanel({ policy, page, canEdit, ask, onClose, onEdit }: PanelProps) {
  const act = useAct();
  const { id, name, on, about, models } = policy;
  const remove = () =>
    ask({
      title: `Delete ${name}?`,
      body: "Its limits stop right away.",
      action: "Delete policy",
      run: async () => (await act(() => deletePolicy({ data: id }), { done: `${name} deleted` })) !== false,
    });
  return (
    <Panel
      open
      onClose={onClose}
      name={name}
      title={<span className="cut">{name}</span>}
      actions={
        canEdit && (
          <Menu
            label={`More for ${name}`}
            acts={[
              {
                label: on ? "Turn off" : "Turn on",
                icon: on ? "Hide" : "Show",
                run: () => void act(() => switchPolicy({ data: { id, on: !on } }), { done: `${name} is ${on ? "off" : "on"}` }),
              },
              { label: "Delete", icon: "Trash", danger: true, line: true, run: remove },
            ]}
          />
        )
      }
      footer={
        canEdit && (
          <Button icon="Edit" onClick={onEdit}>
            Edit
          </Button>
        )
      }
    >
      <div className="panel-part">
        <Facts
          facts={[
            ["Status", <State on={on} />],
            ["Who it is for", audienceOf(policy, page.roles, page.agents)],
            ["Provider", providerOf(page, policy)],
            ["Models", models.join(", ") || "All of them"],
            ["Limit", limitsOf(policy) || "No limit"],
            ["Private details", PERSONAL[policy.personal]],
            ["Prompts", policy.keepsPrompts ? "Kept for 30 days" : "Not kept"],
            ...(about ? ([["Note", about]] as [string, string][]) : []),
          ]}
        />
      </div>
    </Panel>
  );
}
