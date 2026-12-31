import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { ServiceMark } from "@shell/components/brand/service-mark";
import { Button } from "@shell/components/ui/button";
import { useAsk } from "@shell/components/ui/dialog";
import { Grid, type GridColumn } from "@shell/components/ui/grid";
import { Badge, Time } from "@shell/components/ui/marks";
import { Menu } from "@shell/components/ui/menu";
import { Page } from "@shell/components/ui/page";
import { Empty } from "@shell/components/ui/states";
import { accessOf } from "@shell/lib/access";
import { DAY, timeLeft } from "@shell/lib/format";
import { createSearch, useCreateDialog } from "@shell/lib/search";
import { useAccess, useAct, useShell } from "@shell/lib/use-shell";

import { askForDefault, ProviderForm } from "../../components/security/provider-form";
import { ProviderSetup } from "../../components/security/provider-setup";
import { lacksDefault, samlLabel } from "../../components/security/saml";
import {
  deleteSignInProvider,
  loadSignIn,
  type SignInProvider,
  startTestSignIn,
  switchSignInProvider,
} from "../../data/single-sign-on.functions";

export const Route = createFileRoute("/_app/settings/single-sign-on")({
  staticData: { title: "Single Sign-On" },
  validateSearch: createSearch,
  loader: async ({ parentMatchPromise }) => {
    const shell = (await parentMatchPromise).loaderData!;
    const can = accessOf(shell);
    if (!can.admin || !can.has("saml")) return null;
    return loadSignIn({ data: { id: shell.org.id, slug: shell.org.slug } });
  },
  component: SingleSignOn,
});

function SingleSignOn() {
  const can = useAccess();
  const setup = Route.useLoaderData();
  const allowed = can.admin && !!setup;
  const providers = setup?.providers ?? [];
  const [adding, setAdding] = useCreateDialog(allowed);
  const [editing, setEditing] = useState<SignInProvider | null>(null);
  const [menu, question] = useProviderMenu(providers, setEditing);
  const add = (
    <Button look="main" icon="Plus" onClick={() => setAdding(true)}>
      Add provider
    </Button>
  );
  return (
    <Page
      title="Single Sign-On"
      count={providers.length}
      allowed={allowed}
      needs={
        can.has("saml")
          ? "Sign-in settings are for Org Admins."
          : "Single sign-on isn't part of your organization's plan."
      }
      actions={add}
    >
      {setup && (
        <ProviderSetup addresses={setup.addresses} metadata={setup.metadata} open={!providers.length} />
      )}
      <Grid
        label="Sign-in providers"
        className="tokens"
        rows={providers}
        id={(row) => row.id}
        nameOf={(row) => row.name}
        columns={[...columns, menu]}
        onOpen={setEditing}
        empty={
          <Empty sketch="people" title="People sign in with a password" action={add}>
            Connect Okta, Google Workspace, Microsoft or another provider. People then use the account they
            already have.
          </Empty>
        }
      />
      <ProviderForm
        open={adding || !!editing}
        editing={editing}
        providers={providers}
        onClose={() => {
          setAdding(false);
          setEditing(null);
        }}
      />
      {question}
    </Page>
  );
}

const columns: GridColumn<SignInProvider>[] = [
  {
    id: "name",
    label: "Name",
    width: "minmax(200px, 1.5fr)",
    phone: "title",
    cell: (row) => (
      <>
        <ServiceMark name={samlLabel(row.type)} />
        <span className="two">
          <span title={row.name}>{row.name}</span>
          <small>{samlLabel(row.type)}</small>
        </span>
        {row.isDefault && <Badge>Default</Badge>}
      </>
    ),
  },
  {
    id: "print",
    label: "Certificate fingerprint",
    width: "minmax(150px, 1fr)",
    cell: (row) => (
      <code className="cut dim" title={row.fingerprint ?? undefined}>
        {row.fingerprint ?? "Not known"}
      </code>
    ),
  },
  {
    id: "cert",
    label: "Certificate ends",
    width: "120px",
    cell: ({ certUntil }) =>
      certUntil ? (
        <span className={Date.parse(certUntil) - Date.now() < 30 * DAY ? "warn-text" : "dim"}>
          {timeLeft(certUntil)}
        </span>
      ) : (
        <span className="dim">Not known</span>
      ),
  },
  {
    id: "last",
    label: "Last sign-in",
    width: "110px",
    phone: "meta",
    cell: (row) => (
      <span className="dim">
        <Time at={row.lastUsed} />
      </span>
    ),
  },
  {
    id: "state",
    label: "Status",
    width: "60px",
    phone: "side",
    cell: (row) => <Badge tone={row.on ? "good" : "plain"}>{row.on ? "On" : "Off"}</Badge>,
  },
];

function useProviderMenu(providers: SignInProvider[], edit: (row: SignInProvider) => void) {
  const { org } = useShell();
  const act = useAct();
  const [ask, question] = useAsk();

  const change = (row: SignInProvider, next: { on?: boolean; isDefault?: boolean }, done: string) => {
    if (lacksDefault(providers, { id: row.id, ...next })) return askForDefault();
    return act(() => switchSignInProvider({ data: { id: row.id, ...next } }), { done });
  };
  const tryIt = async (row: SignInProvider) => {
    // A browser only lets a press open a tab, and the address is still on its way.
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    const address = await act(() => startTestSignIn({ data: { slug: org.slug, id: row.id } }), {
      failed: `${row.name} didn't answer`,
    });
    if (address && tab) tab.location.href = address;
    else tab?.close();
    return address !== false;
  };

  const column: GridColumn<SignInProvider> = {
    id: "acts",
    label: "",
    width: "34px",
    align: "end",
    phone: "side",
    cell: (row) => (
      <Menu
        label={`More for ${row.name}`}
        acts={[
          {
            label: "Try it",
            icon: "Sync",
            disabled: !row.on,
            run: () =>
              ask({
                title: `Try signing in with ${row.name}?`,
                body: "It opens in a new tab. If it works, you are signed in as that person, and it replaces the sign-in you have now.",
                action: "Try it",
                calm: true,
                run: () => tryIt(row),
              }),
          },
          { label: "Edit", icon: "Edit", run: () => edit(row) },
          !row.isDefault &&
            row.on && {
              label: "Make default",
              icon: "Approved",
              run: () => change(row, { isDefault: true }, `${row.name} is the default`),
            },
          row.on
            ? {
                label: "Turn off",
                icon: "Hide",
                run: () =>
                  ask({
                    title: `Turn off ${row.name}?`,
                    body: "People who have an EnvSync password can still sign in with it. People without one can't get in, so ask them to set one in Account first. Anyone signed in now stays in for up to 8 hours.",
                    action: "Turn off",
                    run: () => change(row, { on: false, isDefault: false }, `${row.name} is off`),
                  }),
              }
            : {
                label: "Turn on",
                icon: "Show",
                run: () => change(row, { on: true }, `${row.name} is on`),
              },
          {
            label: "Delete",
            icon: "Trash",
            danger: true,
            line: true,
            run: () =>
              ask({
                title: `Delete ${row.name}?`,
                body: "Nobody can sign in through it any more. Their accounts stay, and anyone signed in now stays in for up to 8 hours.",
                action: "Delete",
                run: () => {
                  if (lacksDefault(providers, { id: row.id, gone: true })) return askForDefault();
                  return act(() => deleteSignInProvider({ data: row.id }), { done: `${row.name} deleted` });
                },
              }),
          },
        ]}
      />
    ),
  };
  return [column, question] as const;
}
