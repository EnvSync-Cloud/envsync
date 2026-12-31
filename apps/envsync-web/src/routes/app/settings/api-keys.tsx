import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { ApiKeyDialog } from "@/components/settings/api-key-dialog";
import { Button } from "@/components/ui/button";
import { OnceDialog, useAsk } from "@/components/ui/dialog";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Badge, Person, Time } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { Page } from "@/components/ui/page";
import { Empty } from "@/components/ui/states";
import { type ApiKey, deleteApiKey, loadApiKeys, rotateApiKey, updateApiKey } from "@/data/api-keys.functions";
import { pageHasFocus, useHotkey } from "@/lib/hotkeys";
import { createSearch, useCreateDialog } from "@/lib/search";
import { useAct } from "@/lib/use-shell";

const NOTE =
  "A key acts as the person who made it, with the same access, and it never ends by itself. Keys that are off still count toward your plan. For a build server, use a service token inside a project instead.";

export const Route = createFileRoute("/_app/settings/api-keys")({
  staticData: { title: "API Keys", note: NOTE },
  validateSearch: createSearch,
  loader: async ({ parentMatchPromise }) => {
    // Not `accessOf().keys`: a role can have API access and still be refused here.
    const { permissions } = (await parentMatchPromise).loaderData!;
    return permissions.can_manage_api_keys ? loadApiKeys() : null;
  },
  component: function ApiKeysPage() {
    const keys = Route.useLoaderData();
    return keys ? (
      <ApiKeys keys={keys} />
    ) : (
      <Page title="API Keys" allowed={false} needs="API keys are for Org Admins." />
    );
  },
});

function ApiKeys({ keys }: { keys: ApiKey[] }) {
  const act = useAct();
  const [creating, setCreating] = useCreateDialog(true);
  const [renaming, setRenaming] = useState<ApiKey | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [ask, question] = useAsk();
  useHotkey("c", () => setCreating(true), { when: pageHasFocus });

  const flip = ({ id, name, active }: ApiKey) =>
    act(() => updateApiKey({ data: { id, active: !active } }), { done: `${name} is ${active ? "off" : "on"}` });
  const rotate = (key: ApiKey) =>
    ask({
      title: `Rotate ${key.name}?`,
      action: "Rotate",
      body: "The current secret stops working immediately. You will see the new value once.",
      run: async () => {
        const next = await act(() => rotateApiKey({ data: key.id }));
        if (next === false) return false;
        setSecret(next);
      },
    });
  const remove = (key: ApiKey) =>
    ask({
      title: `Delete ${key.name}?`,
      action: "Delete key",
      body: "This cannot be undone. Anything using this key will fail.",
      run: async () =>
        (await act(() => deleteApiKey({ data: key.id }), { done: `${key.name} deleted` })) !== false,
    });

  const columns: GridColumn<ApiKey>[] = [
    {
      id: "name",
      label: "Name",
      width: "minmax(170px, 1.2fr)",
      phone: "title",
      sort: (a, b) => a.name.localeCompare(b.name),
      cell: (key) => (
        <span className="two">
          <span title={key.name}>{key.name}</span>
        </span>
      ),
    },
    {
      id: "key",
      label: "Key",
      width: "minmax(130px, 0.7fr)",
      phone: "meta",
      cell: (key) => <code className="dim">{key.hint}</code>,
    },
    { id: "by", label: "Made by", width: "minmax(120px, 0.7fr)", cell: (key) => <Person user={key.by} /> },
    {
      id: "used",
      label: "Last used",
      width: "110px",
      sort: (a, b) => (b.lastUsed ?? "").localeCompare(a.lastUsed ?? ""),
      cell: (key) => (
        <span className="dim">
          <Time at={key.lastUsed} />
        </span>
      ),
    },
    {
      id: "state",
      label: "Status",
      width: "80px",
      phone: "side",
      cell: (key) => <Badge tone={key.active ? "good" : "plain"}>{key.active ? "On" : "Off"}</Badge>,
    },
    {
      id: "acts",
      label: "",
      width: "34px",
      align: "end",
      phone: "side",
      cell: (key) => (
        <Menu
          label={`More for ${key.name}`}
          acts={[
            {
              label: key.active ? "Turn off" : "Turn on",
              icon: key.active ? "Hide" : "Show",
              run: () => void flip(key),
            },
            { label: "Rename", icon: "Edit", run: () => setRenaming(key) },
            { label: "Rotate", icon: "Sync", run: () => rotate(key) },
            { label: "Delete", icon: "Trash", danger: true, line: true, run: () => remove(key) },
          ]}
        />
      ),
    },
  ];

  const createButton = (shortcut?: string) => (
    <Button look="main" icon="Plus" keys={shortcut} onClick={() => setCreating(true)}>
      Create API key
    </Button>
  );
  return (
    <Page
      title="API Keys"
      count={keys.length}
      note={NOTE}
      actions={createButton("c")}
    >
      <Grid
        label="API keys"
        className="tokens"
        rows={keys}
        id={(key) => key.id}
        nameOf={(key) => key.name}
        columns={columns}
        empty={
          <Empty sketch="keys" title="No API keys yet" action={createButton()}>
            Keys let your own tools talk to EnvSync.
          </Empty>
        }
      />
      <ApiKeyDialog
        open={creating || renaming !== null}
        editing={renaming}
        onClose={() => {
          setCreating(false);
          setRenaming(null);
        }}
        onCreated={setSecret}
      />
      <OnceDialog
        title="Copy your key now"
        note="You won't be able to see it again."
        label="API key"
        value={secret}
        onClose={() => setSecret(null)}
      />
      {question}
    </Page>
  );
}
