import { useState } from "react";

import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/fields";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Badge, EnvMark, Time } from "@/components/ui/marks";
import { useForm } from "@/components/ui/quick-form";
import { Empty, Note } from "@/components/ui/states";
import { type AgentChange, approveAgentChange } from "@/data/requests.functions";
import { valueProblem } from "@/lib/keys";
import { useAccess, useAct, useShell } from "@/lib/use-shell";

/** Secrets that connected agents asked for. Whoever approves one types its value. */
export function AgentChanges({ changes }: { changes: AgentChange[] }) {
  const { projects } = useShell();
  const can = useAccess();
  const [open, setOpen] = useState<AgentChange | null>(null);
  const placeOf = ({ projectId, envId }: AgentChange) => {
    const project = projects.find((one) => one.id === projectId);
    return { project, env: project?.environments.find((one) => one.id === envId) };
  };

  const columns: GridColumn<AgentChange>[] = [
    {
      id: "key",
      label: "Key",
      width: "minmax(170px, 1.2fr)",
      phone: "title",
      cell: ({ key }) => <code title={key}>{key}</code>,
    },
    {
      id: "agent",
      label: "Asked by",
      width: "minmax(110px, 0.7fr)",
      cell: ({ agent }) => <span className="cut">{agent}</span>,
    },
    {
      id: "where",
      label: "Where",
      width: "minmax(170px, 1fr)",
      phone: "meta",
      cell: (change) => {
        const { project, env } = placeOf(change);
        if (!project || !env) return <span className="dim">Deleted</span>;
        return (
          <span className="env-name">
            <EnvMark color={env.color} closed={env.isProtected} />
            <span>
              {project.name}, {env.name}
            </span>
          </span>
        );
      },
    },
    {
      id: "what",
      label: "What",
      width: "80px",
      cell: ({ operation }) => <span className="dim">{operation === "CREATE" ? "Add" : "Change"}</span>,
    },
    {
      id: "at",
      label: "Asked",
      width: "100px",
      cell: ({ at }) => (
        <span className="dim">
          <Time at={at} />
        </span>
      ),
    },
    {
      id: "state",
      label: "Status",
      width: "110px",
      align: "end",
      phone: "side",
      cell: (change) => {
        if (!change.waiting) return <Badge tone="good">Applied</Badge>;
        if (!can.admin || !placeOf(change).env) return <Badge tone="warn">Waiting</Badge>;
        return (
          <Button aria-label={`Approve ${change.key}`} onClick={() => setOpen(change)}>
            Approve
          </Button>
        );
      },
    },
  ];

  return (
    <div>
      <div className="strip">
        <Note icon="Agent">
          An agent names the key it needs and never sends a value.{" "}
          {can.admin
            ? "When you approve, you type the value yourself and it is saved as a secret."
            : "An Org Admin approves it and types the value."}
        </Note>
      </div>
      <Grid
        label="Agent secret changes"
        className="tokens"
        rows={changes}
        id={(change) => change.id}
        nameOf={(change) => change.key}
        columns={columns}
        empty={
          <Empty sketch="requests" title="No agent has asked for a secret">
            When a connected agent needs a new secret, or a new value for one, it shows up here.
          </Empty>
        }
      />
      <ApproveChange change={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function ApproveChange({ change, onClose }: { change: AgentChange | null; onClose: () => void }) {
  const { projects } = useShell();
  const act = useAct();
  // Keeps the words in place while the dialog fades out.
  const [last, setLast] = useState(change);
  if (change && change !== last) setLast(change);
  const { form, set, tried, setTried } = useForm(!!change, () => ({ value: "" }));
  const problem = valueProblem(form.value);
  const project = projects.find((one) => one.id === last?.projectId);
  const env = project?.environments.find((one) => one.id === last?.envId);

  const submit = async () => {
    setTried(true);
    if (!change || problem) return false;
    const saved = await act(() => approveAgentChange({ data: { id: change.id, value: form.value } }), {
      done: `${change.key} saved in ${env?.name}`,
      description: `${change.agent} asked for it. The value came from you.`,
      failed: "Nothing was saved",
    });
    return saved !== false;
  };

  return (
    <FormDialog
      open={!!change}
      onClose={onClose}
      title={`Approve ${last?.key}`}
      submit="Approve and save"
      note={`${last?.agent} asked to ${last?.operation === "CREATE" ? "add" : "change"} it in ${project?.name}, ${env?.name}.`}
      onSubmit={submit}
    >
      {env?.isProtected && (
        <Note icon="Policy">
          {env.name} is protected. Approving here saves the value right away, without a change request.
        </Note>
      )}
      <TextField
        label="Value"
        type="password"
        autoComplete="new-password"
        mono
        autoFocus
        value={form.value}
        onChange={(value) => set({ value })}
        error={tried && problem}
      />
    </FormDialog>
  );
}
