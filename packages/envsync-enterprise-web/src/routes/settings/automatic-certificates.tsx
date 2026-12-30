import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { Button, IconButton } from "@shell/components/ui/button";
import { OnceDialog, useAsk } from "@shell/components/ui/dialog";
import { Grid, type GridColumn } from "@shell/components/ui/grid";
import { Badge, Time } from "@shell/components/ui/marks";
import { Page } from "@shell/components/ui/page";
import { Empty, Facts, Section } from "@shell/components/ui/states";
import { accessOf } from "@shell/lib/access";
import { copy } from "@shell/lib/copy";
import { formatDay, timeLeft } from "@shell/lib/format";
import { createSearch, useCreateDialog } from "@shell/lib/search";
import { useAccess, useAct, useConfig, useShell } from "@shell/lib/use-shell";

import {
  type AcmeCertificate,
  createAcmeSignIn,
  loadAcme,
  revokeAcmeCertificate,
} from "../../data/automatic-certificates.functions";

export const Route = createFileRoute("/_app/settings/automatic-certificates")({
  staticData: { title: "Automatic Certificates" },
  validateSearch: createSearch,
  loader: async ({ parentMatchPromise }) => {
    const can = accessOf((await parentMatchPromise).loaderData!);
    return can.admin && can.certificates ? loadAcme() : null;
  },
  component: AutomaticCertificates,
});

function AutomaticCertificates() {
  const can = useAccess();
  const acme = Route.useLoaderData();
  const navigate = useNavigate();
  const act = useAct();
  const [ask, question] = useAsk();
  const [made, setMade] = useState<string | null>(null);
  const [asked, setAsked] = useCreateDialog(!!acme);

  const make = () =>
    ask({
      title: "Make a sign-in?",
      body: "For one tool that fetches certificates by itself, like cert-manager. You can't revoke it later.",
      action: "Make sign-in",
      calm: true,
      run: async () => {
        const signIn = await act(() => createAcmeSignIn());
        if (signIn === false) return false;
        setMade(signIn);
      },
    });
  useEffect(() => {
    if (!asked) return;
    setAsked(false);
    make();
  }, [asked]);

  const revoke = ({ id, names, serial }: AcmeCertificate) =>
    ask({
      title: `Revoke ${serial}?`,
      body: `Anything that checks the revocation list stops trusting ${names.join(" and ")}. This cannot be undone.`,
      action: "Revoke",
      run: () => act(() => revokeAcmeCertificate({ data: id }), { done: `${names[0]} revoked` }),
    });

  return (
    <Page
      title="Automatic Certificates"
      count={acme?.certificates.length}
      allowed={can.admin && can.certificates}
      needs={
        can.certificates
          ? "Automatic certificates are for Org Admins."
          : "Certificates aren't part of your organization's plan."
      }
      actions={
        acme && (
          <Button look="main" icon="Plus" onClick={make}>
            New sign-in
          </Button>
        )
      }
    >
      {acme ? (
        <div className="column" data-wide>
          <HowItWorks />
          <Section
            title="Sign-ins"
            note="Each tool needs one. A sign-in can't be revoked, so keep its key somewhere only that tool can read."
          >
            <div className="lines">
              {acme.signIns.map((row) => (
                <div key={row.id}>
                  <span className="grow">
                    <code className="cut" title={row.keyId}>
                      {row.keyId}
                    </code>
                    <small>By {row.by}</small>
                  </span>
                  <span className="dim">
                    Made <Time at={row.at} />
                  </span>
                </div>
              ))}
              {!acme.signIns.length && (
                <NothingYet title="No sign-ins yet">
                  Make one for each tool that should fetch certificates.
                </NothingYet>
              )}
            </div>
          </Section>
          <Section title="Issued certificates" note="Revoked ones stay on the list.">
            <Issued rows={acme.certificates} onRevoke={revoke} />
          </Section>
        </div>
      ) : (
        <Empty
          sketch="keys"
          title="No certificate authority yet"
          action={
            <Button look="main" onClick={() => navigate({ to: "/settings/certificates" as string })}>
              Open Certificates
            </Button>
          }
        >
          Set up your certificate authority first. Tools like cert-manager can then fetch certificates by
          themselves.
        </Empty>
      )}
      <OnceDialog
        title="Save the sign-in now"
        note="It is shown once and can't be revoked."
        label="Sign-in"
        value={made}
        onClose={() => setMade(null)}
      />
      {question}
    </Page>
  );
}

function HowItWorks() {
  const { apiUrl } = useConfig();
  const { slug } = useShell().org;
  const address = `${apiUrl}/api/acme/${slug}/directory`;
  return (
    <Section
      title="How it works"
      note="Tools like cert-manager and Caddy fetch certificates here and renew them by themselves. They speak ACME."
    >
      <div className="card acme-how">
        <Facts
          facts={[
            [
              "Address",
              <>
                <code>{address}</code>
                <IconButton icon="Copy" label="Copy the address" onClick={() => copy(address, "Address")} />
              </>,
            ],
            [
              "Names",
              <span>
                They must end in <code>.internal</code> or contain <code>{slug}</code>.
              </span>,
            ],
            ["Checks", "There is no challenge step. A tool with a sign-in gets any of these names."],
          ]}
        />
      </div>
    </Section>
  );
}

const NothingYet = ({ title, children }: { title: string; children: string }) => (
  <div>
    <span className="grow">
      <span>{title}</span>
      <small>{children}</small>
    </span>
  </div>
);

function stateOf({ revokedAt, until }: AcmeCertificate) {
  if (revokedAt) return "Revoked";
  return until && Date.parse(until) < Date.now() ? "Ended" : "Valid";
}
const TONES = { Valid: "good", Revoked: "bad", Ended: "plain" } as const;

type IssuedProps = { rows: AcmeCertificate[]; onRevoke: (row: AcmeCertificate) => void };

function Issued({ rows, onRevoke }: IssuedProps) {
  if (!rows.length) {
    return (
      <div className="lines">
        <NothingYet title="No certificates issued yet">
          They show here once a tool fetches its first one.
        </NothingYet>
      </div>
    );
  }
  const columns: GridColumn<AcmeCertificate>[] = [
    {
      id: "names",
      label: "Names",
      width: "minmax(170px, 1.5fr)",
      phone: "title",
      cell: ({ names: [first, ...others] }) => (
        <span className="two">
          <span title={[first, ...others].join(", ")}>{first}</span>
          {others.length > 0 && <small title={others.join(", ")}>and {others.join(", ")}</small>}
        </span>
      ),
    },
    {
      id: "serial",
      label: "Serial",
      width: "110px",
      phone: "meta",
      cell: ({ serial }) => (
        <code className="cut dim" title={serial}>
          {serial}
        </code>
      ),
    },
    {
      id: "issued",
      label: "Issued",
      width: "100px",
      cell: (row) => (
        <span className="dim">
          <Time at={row.issued} />
        </span>
      ),
    },
    {
      id: "until",
      label: "Ends",
      width: "90px",
      cell: (row) => <span className="dim">{row.until ? timeLeft(row.until) : "Not known"}</span>,
    },
    {
      id: "state",
      label: "Status",
      width: "80px",
      phone: "side",
      cell: (row) => (
        <Badge
          tone={TONES[stateOf(row)]}
          title={row.revokedAt ? `Revoked ${formatDay(row.revokedAt)}` : undefined}
        >
          {stateOf(row)}
        </Badge>
      ),
    },
    {
      id: "acts",
      label: "",
      width: "76px",
      align: "end",
      phone: "side",
      cell: (row) =>
        stateOf(row) === "Valid" && (
          <Button look="ghost" aria-label={`Revoke ${row.names[0]}`} onClick={() => onRevoke(row)}>
            Revoke
          </Button>
        ),
    },
  ];
  return (
    <div className="lines table">
      <Grid
        label="Issued certificates"
        className="tokens"
        rows={rows}
        id={(row) => row.id}
        nameOf={(row) => row.names[0] ?? row.serial}
        columns={columns}
      />
    </div>
  );
}
