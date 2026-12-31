import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { type EditedWebhook, WebhookDialog } from "@/components/settings/webhook-dialog";
import { Button } from "@/components/ui/button";
import { useAsk } from "@/components/ui/dialog";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Badge, Person, Time } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { Page } from "@/components/ui/page";
import { Empty } from "@/components/ui/states";
import { toast } from "@/components/ui/toast";
import {
  deleteWebhook,
  loadWebhookAddress,
  loadWebhooks,
  switchWebhook,
  type Webhook,
} from "@/data/webhooks.functions";
import { accessOf } from "@/lib/access";
import { messageOf } from "@/lib/app-error";
import { copyLater } from "@/lib/copy";
import { count } from "@/lib/format";
import { pageHasFocus, useHotkey } from "@/lib/hotkeys";
import { createSearch, useCreateDialog } from "@/lib/search";
import { useBusy } from "@/lib/use-busy";
import { useAccess, useAct, useShell } from "@/lib/use-shell";
import { eventName, WEBHOOK_KINDS } from "@/lib/webhooks";

export const Route = createFileRoute("/_app/settings/webhooks")({
  staticData: { title: "Webhooks" },
  validateSearch: createSearch,
  loader: async ({ parentMatchPromise }) => {
    const can = accessOf((await parentMatchPromise).loaderData!);
    return can.view ? loadWebhooks() : null;
  },
  component: function WebhooksPage() {
    const webhooks = Route.useLoaderData();
    return webhooks ? <Webhooks webhooks={webhooks} /> : <Page title="Webhooks" allowed={false} />;
  },
});

function Webhooks({ webhooks }: { webhooks: Webhook[] }) {
  const { projects } = useShell();
  const { webhooks: manages } = useAccess();
  const act = useAct();
  const [creating, setCreating] = useCreateDialog(manages);
  const [editing, setEditing] = useState<EditedWebhook | null>(null);
  const [, run] = useBusy();
  const [ask, question] = useAsk();
  useHotkey("c", () => manages && setCreating(true), { when: pageHasFocus });

  const edit = (hook: Webhook) =>
    run(async () => {
      try {
        setEditing({ ...hook, address: await loadWebhookAddress({ data: hook.id }) });
      } catch (error) {
        toast.error(messageOf(error));
      }
    });
  const flip = ({ id, name, active }: Webhook) =>
    act(() => switchWebhook({ data: { id, active: !active } }), { done: `${name} is ${active ? "off" : "on"}` });
  const remove = (hook: Webhook) =>
    ask({
      title: `Delete ${hook.name}?`,
      action: "Delete webhook",
      body: "This cannot be undone. Delivery to this URL will stop.",
      run: async () =>
        (await act(() => deleteWebhook({ data: hook.id }), { done: `${hook.name} deleted` })) !== false,
    });

  const about = ({ projectId }: Webhook) =>
    projectId
      ? (projects.find((project) => project.id === projectId)?.name ?? "A deleted project")
      : "Whole organization";

  const columns: GridColumn<Webhook>[] = [
    {
      id: "name",
      label: "Name",
      width: "minmax(130px, 1.3fr)",
      phone: "title",
      cell: (hook) => (
        <span className="two">
          <span title={hook.name}>{hook.name}</span>
          <small>{`••••••••${hook.ending}`}</small>
        </span>
      ),
    },
    {
      id: "type",
      label: "Sends to",
      width: "100px",
      cell: (hook) => <span className="dim">{WEBHOOK_KINDS[hook.kind]}</span>,
    },
    {
      id: "from",
      label: "About",
      width: "minmax(80px, 0.6fr)",
      cell: (hook) => <span className="cut dim">{about(hook)}</span>,
    },
    { id: "by", label: "Created by", width: "minmax(90px, 0.6fr)", cell: (hook) => <Person user={hook.by} /> },
    {
      id: "events",
      label: "Events",
      width: "60px",
      align: "end",
      phone: "meta",
      cell: (hook) => (
        <span className="num" title={hook.events.map(eventName).join(", ")}>
          {count(hook.events.length, "event")}
        </span>
      ),
    },
    {
      id: "last",
      label: "Last sent",
      width: "90px",
      cell: (hook) => (
        <span className="dim">
          <Time at={hook.lastSent} />
        </span>
      ),
    },
    {
      id: "state",
      label: "Status",
      width: "60px",
      phone: "side",
      cell: (hook) => <Badge tone={hook.active ? "good" : "plain"}>{hook.active ? "On" : "Off"}</Badge>,
    },
    ...(manages
      ? [
          {
            id: "acts",
            label: "",
            width: "34px",
            align: "end" as const,
            phone: "side" as const,
            cell: (hook: Webhook) => (
              <Menu
                label={`More for ${hook.name}`}
                acts={[
                  {
                    label: hook.active ? "Turn off" : "Turn on",
                    icon: hook.active ? "Hide" : "Show",
                    run: () => void flip(hook),
                  },
                  { label: "Edit", icon: "Edit", run: () => void edit(hook) },
                  {
                    label: "Copy address",
                    icon: "Copy",
                    run: () => void copyLater(() => loadWebhookAddress({ data: hook.id }), "Address"),
                  },
                  { label: "Delete", icon: "Trash", danger: true, line: true, run: () => remove(hook) },
                ]}
              />
            ),
          },
        ]
      : []),
  ];

  const createButton = (keys?: string) =>
    manages && (
      <Button look="main" icon="Plus" keys={keys} onClick={() => setCreating(true)}>
        New webhook
      </Button>
    );
  return (
    <Page
      title="Webhooks"
      count={webhooks.length}
      note={!manages && "Only Org Admins add, change or delete webhooks."}
      actions={createButton("c")}
    >
      <Grid
        label="Webhooks"
        className="tokens"
        rows={webhooks}
        id={(hook) => hook.id}
        nameOf={(hook) => hook.name}
        columns={columns}
        onOpen={manages ? (hook) => void edit(hook) : undefined}
        empty={
          <Empty sketch="log" title="No webhooks yet" action={createButton()}>
            Tell another service when something changes here, like a Slack channel or your deploy server.
          </Empty>
        }
      />
      <WebhookDialog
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
