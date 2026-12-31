import { useState } from "react";

import { Button } from "@/components/ui/button";
import { OnceDialog, useAsk } from "@/components/ui/dialog";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Badge, Time } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { Empty, Section } from "@/components/ui/states";
import { toast } from "@/components/ui/toast";
import { revokeOldValue, revokeToken, rotateToken } from "@/data/project-settings.functions";
import type { Environment } from "@/data/session.functions";
import { DAY, formatDay, formatMoment, timeLeft } from "@/lib/format";
import { useAct, useProject } from "@/lib/use-shell";

import { CreateToken } from "./create-token";
import type { Token } from "./tokens";

const reachOf = ({ scopes }: Token, environments: Environment[]) =>
  scopes
    .map(({ env, path }) => {
      const name = env
        ? (environments.find((one) => one.id === env)?.name ?? "Deleted environment")
        : "All environments";
      return path === "/" ? name : `${name} ${path}`;
    })
    .join(", ");

function TokenState({ state, overlapUntil }: Token) {
  if (state === "expired") return <Badge tone="bad">Expired</Badge>;
  if (state === "active") return <Badge tone="good">Active</Badge>;
  return (
    <Badge tone="warn" title={overlapUntil ? `The old value still works until ${formatMoment(overlapUntil)}` : undefined}>
      Rotating
    </Badge>
  );
}

/** `tokens` is null for someone who can't manage them. */
export function ServiceTokens({ tokens }: { tokens: Token[] | null }) {
  const { environments } = useProject();
  const act = useAct();
  const [ask, question] = useAsk();
  const [creating, setCreating] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);

  const rotate = (token: Token) =>
    ask({
      title: `Rotate ${token.name}?`,
      body: `The previous value stays valid for 24 hours, and you can rotate again after that. You will see the new token once. It still ends on ${formatDay(token.expiresAt)}, because rotating doesn't add time.`,
      action: "Rotate",
      calm: true,
      run: async () => {
        const value = await act(() => rotateToken({ data: token.id }));
        if (value === false) return false;
        setFresh(value);
      },
    });
  const revokeOld = (token: Token) =>
    ask({
      title: `Revoke the old value of ${token.name}?`,
      body: "Anything that still uses the old value loses access immediately. The new value keeps working, and you can rotate again.",
      action: "Revoke old value",
      run: async () => {
        if ((await act(() => revokeOldValue({ data: token }))) === false) return false;
        toast(`The old value of ${token.name} stopped working`);
      },
    });
  const revoke = (token: Token) => {
    const both = token.state === "rotating" ? ", with the old value or the new one" : "";
    ask({
      title: `Revoke ${token.name}?`,
      body: `Clients using this token lose access immediately${both}.`,
      action: "Revoke",
      run: async () => {
        if ((await act(() => revokeToken({ data: token }))) === false) return false;
        toast(`${token.name} revoked`);
      },
    });
  };

  const columns: GridColumn<Token>[] = [
    {
      id: "name",
      label: "Name",
      width: "minmax(96px, 1fr)",
      phone: "title",
      cell: ({ name }) => (
        <span className="cut" title={name}>
          {name}
        </span>
      ),
    },
    {
      id: "scope",
      label: "Can reach",
      width: "minmax(96px, 1fr)",
      phone: "meta",
      cell: (token) => (
        <span className="cut dim" title={reachOf(token, environments)}>
          {reachOf(token, environments)}
        </span>
      ),
    },
    {
      id: "write",
      label: "Permission",
      width: "104px",
      cell: ({ write }) => (write ? "Read and write" : "Read"),
    },
    {
      id: "used",
      label: "Last used",
      width: "92px",
      cell: ({ lastUsed }) => (
        <span className="dim">
          <Time at={lastUsed} />
        </span>
      ),
    },
    {
      id: "ends",
      label: "Expires",
      width: "92px",
      cell: ({ expiresAt }) => (
        <span className={Date.parse(expiresAt) - Date.now() < 14 * DAY ? "warn-text" : "dim"} suppressHydrationWarning>
          {timeLeft(expiresAt)}
        </span>
      ),
    },
    { id: "state", label: "Status", width: "84px", phone: "side", cell: TokenState },
    {
      id: "acts",
      label: "",
      width: "34px",
      align: "end",
      phone: "side",
      cell: (token) => {
        const rotating = token.state === "rotating";
        return (
          <Menu
            label={`More for ${token.name}`}
            acts={[
              token.state !== "expired" && {
                label: rotating ? "Rotate after the overlap" : "Rotate",
                icon: "Sync",
                disabled: rotating,
                run: () => rotate(token),
              },
              rotating &&
                token.older.length > 0 && { label: "Revoke old value", icon: "Lock", run: () => revokeOld(token) },
              { label: "Revoke", icon: "Trash", danger: true, run: () => revoke(token) },
            ]}
          />
        );
      },
    },
  ];
  const create = (
    <Button icon="Plus" onClick={() => setCreating(true)}>
      Create token
    </Button>
  );

  return (
    <Section
      id="tokens"
      title="Service tokens"
      note="Let a build server or an app read this project without a person signed in. Each one reaches only what you pick."
      actions={tokens && create}
    >
      {tokens ? (
        <div className="lines table">
          <Grid
            label="Service tokens"
            className="tokens"
            rows={tokens}
            id={(token) => token.id}
            nameOf={(token) => token.name}
            columns={columns}
            empty={
              <Empty sketch="keys" title="No service tokens" action={create}>
                Create one so CI can read or write this project's secrets.
              </Empty>
            }
          />
        </div>
      ) : (
        <p className="nothing">Only Org Admins see and manage service tokens.</p>
      )}
      <CreateToken open={creating} onClose={() => setCreating(false)} onCreated={setFresh} />
      {question}
      <OnceDialog
        title="Copy your token now"
        note="You won't be able to see it again."
        label="Service token"
        value={fresh}
        onClose={() => setFresh(null)}
      />
    </Section>
  );
}
