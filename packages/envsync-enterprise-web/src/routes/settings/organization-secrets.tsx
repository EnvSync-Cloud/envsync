import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@shell/components/ui/button";
import { useAsk } from "@shell/components/ui/dialog";
import { Grid } from "@shell/components/ui/grid";
import { Person, Time } from "@shell/components/ui/marks";
import { Page, Panel } from "@shell/components/ui/page";
import { Empty } from "@shell/components/ui/states";
import { loadPeople } from "@shell/data/projects.functions";
import { count } from "@shell/lib/format";
import { useAccess, useAct } from "@shell/lib/use-shell";

import { nameAt } from "../../components/organization-secrets/history";
import { SecretDetails } from "../../components/organization-secrets/secret-details";
import { SecretDialog } from "../../components/organization-secrets/secret-dialog";
import {
  goBack,
  loadOrganizationSecrets,
  type OrganizationSecret,
} from "../../data/organization-secrets.functions";

export const Route = createFileRoute("/_app/settings/organization-secrets")({
  staticData: { title: "Organization Secrets" },
  loader: async () => {
    const [secrets, people] = await Promise.all([loadOrganizationSecrets(), loadPeople()]);
    return { secrets, people };
  },
  component: OrganizationSecrets,
});

function OrganizationSecrets() {
  const { secrets, people } = Route.useLoaderData();
  const can = useAccess();
  const act = useAct();
  const router = useRouter();
  const [ask, question] = useAsk();
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<"new" | OrganizationSecret | null>(null);
  const included = can.has("integrations");
  const open = secrets.find(({ id }) => id === openId);

  const askGoBack = ({ id, name, version, edits }: OrganizationSecret, to: number) => {
    const before = nameAt(edits, to, name);
    ask({
      title: `Go back to ${before}?`,
      body: "The name, the note and the value become what they were. Going back adds a new version, so you can undo it.",
      action: "Go back",
      calm: true,
      run: async () => {
        const answer = await act(() => goBack({ data: { id, version, to } }), { done: `${before} is back` });
        // Part of it may have gone through, so show what is there now.
        if (answer === false) await router.invalidate();
      },
    });
  };

  const add = (
    <Button look="main" icon="Plus" onClick={() => setForm("new")}>
      Add secret
    </Button>
  );

  return (
    <Page
      title="Organization Secrets"
      count={secrets.length}
      allowed={can.admin && included}
      needs={included ? "Organization secrets are for Org Admins." : "Your plan doesn't include integrations."}
      actions={add}
      side={
        <Panel
          open={!!open}
          onClose={() => setOpenId(null)}
          name={open?.name ?? ""}
          title={<span className="cut">{open?.name}</span>}
        >
          {open && (
            <SecretDetails
              secret={open}
              people={people}
              onEdit={() => setForm(open)}
              onGoBack={(version) => askGoBack(open, version)}
            />
          )}
        </Panel>
      }
    >
      <Grid
        label="Organization secrets"
        className="tokens"
        rows={secrets}
        id={({ id }) => id}
        nameOf={({ name }) => name}
        current={openId}
        onOpen={({ id }) => setOpenId(id)}
        columns={[
          {
            id: "name",
            label: "Name",
            width: "minmax(200px, 1.6fr)",
            phone: "title",
            cell: ({ name, note }) => (
              <span className="two">
                <span title={name}>{name}</span>
                <small title={note}>{note || "No note"}</small>
              </span>
            ),
          },
          {
            id: "by",
            label: "Changed by",
            width: "minmax(130px, 0.8fr)",
            cell: ({ edits: [last] }) =>
              last ? (
                <Person user={people.find(({ id }) => id === last.actor)} />
              ) : (
                <span className="dim">Not changed yet</span>
              ),
          },
          {
            id: "at",
            label: "Changed",
            width: "110px",
            phone: "meta",
            cell: ({ changedAt }) => (
              <span className="dim">
                <Time at={changedAt} />
              </span>
            ),
          },
          {
            id: "versions",
            label: "History",
            width: "100px",
            cell: ({ version }) => <span className="dim">{count(version, "version")}</span>,
          },
        ]}
        empty={
          <Empty sketch="keys" title="No organization secrets yet" action={add}>
            Tokens EnvSync itself signs in with, like the one for Vercel or your cloud. Projects can't read them.
          </Empty>
        }
      />
      <SecretDialog
        open={form !== null}
        onClose={() => setForm(null)}
        secrets={secrets}
        people={people}
        editing={form === "new" ? null : form}
      />
      {question}
    </Page>
  );
}
