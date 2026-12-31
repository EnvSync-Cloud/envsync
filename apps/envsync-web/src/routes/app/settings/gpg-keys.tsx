import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { GenerateKey, ImportKey } from "@/components/gpg-keys/add-key";
import { SignWithKey, VerifySignature } from "@/components/gpg-keys/signing";
import { algorithmName, inFours, TRUST } from "@/components/gpg-keys/words";
import { Button, IconButton } from "@/components/ui/button";
import { useAsk } from "@/components/ui/dialog";
import { Grid, type GridColumn } from "@/components/ui/grid";
import { Badge } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { Page } from "@/components/ui/page";
import { QuickForm } from "@/components/ui/quick-form";
import { Empty } from "@/components/ui/states";
import {
  deleteGpgKey,
  extendGpgKey,
  type GpgKey,
  type GpgTrust,
  loadGpgKeys,
  readPublicKey,
  replaceGpgKey,
  revokeGpgKey,
  setGpgTrust,
} from "@/data/gpg-keys.functions";
import { accessOf } from "@/lib/access";
import { copy, copyLater } from "@/lib/copy";
import { DAY, timeLeft } from "@/lib/format";
import { createSearch, useCreateDialog } from "@/lib/search";
import { useLast } from "@/lib/use-last";
import { useAccess, useAct } from "@/lib/use-shell";

export const Route = createFileRoute("/_app/settings/gpg-keys")({
  staticData: { title: "GPG Keys" },
  validateSearch: createSearch,
  loader: async ({ parentMatchPromise }) => {
    const can = accessOf((await parentMatchPromise).loaderData!);
    return can.view ? loadGpgKeys() : { keys: [], manages: false };
  },
  component: GpgKeys,
});

const STATUS = {
  active: ["good", "Active"],
  expired: ["bad", "Expired"],
  revoked: ["bad", "Revoked"],
  superseded: ["plain", "Replaced"],
} as const;

/** The API counts from today, and an extension should start where the key ends. */
const daysUntil = (at: string) => Math.max(0, Math.ceil((new Date(at).getTime() - Date.now()) / DAY));

function GpgKeys() {
  const { keys, manages: role } = Route.useLoaderData();
  const can = useAccess();
  const act = useAct();
  const [ask, question] = useAsk();
  const manages = can.admin || role;
  const [generating, setGenerating] = useCreateDialog(manages);
  const [importing, setImporting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [signer, setSigner] = useState<GpgKey | null>(null);
  const [trusting, setTrusting] = useState<GpgKey | null>(null);
  const trusted = useLast(trusting);

  const replace = ({ id, name, isDefault }: GpgKey) =>
    ask({
      title: `Replace ${name} with a new key?`,
      body: "The new key signs from now on. The old one can't sign any more, and what it signed can still be checked.",
      action: "Replace",
      calm: true,
      run: async () =>
        (await act(() => replaceGpgKey({ data: { id, name, isDefault } }), {
          done: `${name} has a new key`,
          description: "Share the new public key with anyone who checks your signatures.",
        })) !== false,
    });
  const revoke = ({ id, name }: GpgKey) =>
    ask({
      title: `Revoke ${name}?`,
      body: "It can't sign anything after this. This cannot be undone.",
      action: "Revoke",
      run: async () => (await act(() => revokeGpgKey({ data: id }), { done: `${name} revoked` })) !== false,
    });
  const remove = ({ id, name }: GpgKey) =>
    ask({
      title: `Delete ${name}?`,
      body: "The private half goes too, so nobody can sign with it again. This cannot be undone.",
      action: "Delete key",
      run: async () => (await act(() => deleteGpgKey({ data: id }), { done: `${name} deleted` })) !== false,
    });
  const extend = ({ id, name, expiresAt }: GpgKey) =>
    act(() => extendGpgKey({ data: { id, days: daysUntil(expiresAt!) + 90 } }), {
      done: `${name} lasts 90 days longer`,
    });

  const columns: GridColumn<GpgKey>[] = [
    {
      id: "name",
      label: "Name",
      width: "minmax(170px, 1.1fr)",
      phone: "title",
      cell: ({ name, email, isDefault }) => (
        <>
          <span className="two">
            <span title={name}>{name}</span>
            <small title={email}>{email}</small>
          </span>
          {isDefault && <Badge>Default</Badge>}
        </>
      ),
    },
    {
      id: "print",
      label: "Fingerprint",
      width: "minmax(150px, 1fr)",
      cell: ({ fingerprint }) => (
        <>
          <code className="dim" title={inFours(fingerprint)}>
            …{inFours(fingerprint).slice(-19)}
          </code>
          <IconButton
            icon="Copy"
            className="hover-act"
            label="Copy the fingerprint"
            onClick={() => copy(fingerprint, "Fingerprint")}
          />
        </>
      ),
    },
    {
      id: "trust",
      label: "Trust",
      width: "90px",
      cell: ({ trust }) => (
        <span className="dim">{TRUST.find((one) => one.value === trust)?.label ?? "Not set"}</span>
      ),
    },
    {
      id: "algorithm",
      label: "Algorithm",
      width: "130px",
      cell: (row) => <span className="dim">{algorithmName(row)}</span>,
    },
    {
      id: "ends",
      label: "Expires",
      width: "100px",
      cell: ({ expiresAt }) => <span className="dim">{expiresAt ? timeLeft(expiresAt) : "Never"}</span>,
    },
    {
      id: "status",
      label: "Status",
      width: "80px",
      phone: "side",
      cell: ({ status }) => <Badge tone={STATUS[status][0]}>{STATUS[status][1]}</Badge>,
    },
  ];
  if (manages) {
    columns.push({
      id: "acts",
      label: "",
      width: "34px",
      align: "end",
      phone: "side",
      cell: (row) => {
        const active = row.status === "active";
        const live = active || row.status === "expired";
        return (
          <Menu
            label={`More for ${row.name}`}
            acts={[
              active && { label: "Sign data", icon: "Edit", run: () => setSigner(row) },
              {
                label: "Copy public key",
                icon: "Copy",
                run: () => copyLater(() => readPublicKey({ data: row.id }), "Public key"),
              },
              live && { label: "Replace with a new key", icon: "Rotate key", run: () => replace(row) },
              live && { label: "How far to trust it", icon: "Policy", run: () => setTrusting(row) },
              live &&
                !!row.expiresAt && { label: "Extend by 90 days", icon: "Time-boxed", run: () => extend(row) },
              live && { label: "Revoke", icon: "Denied", line: true, danger: true, run: () => revoke(row) },
              { label: "Delete", icon: "Trash", danger: true, run: () => remove(row) },
            ]}
          />
        );
      },
    });
  }

  const generate = manages && (
    <Button look="main" icon="Plus" onClick={() => setGenerating(true)}>
      Generate key
    </Button>
  );
  return (
    <Page
      title="GPG Keys"
      count={keys.length}
      allowed={can.view}
      actions={
        <>
          {keys.length > 0 && (
            <Button icon="Check" onClick={() => setVerifying(true)}>
              Verify signature
            </Button>
          )}
          {manages && (
            <Button icon="Import" onClick={() => setImporting(true)}>
              Import
            </Button>
          )}
          {generate}
        </>
      }
    >
      <Grid
        label="GPG keys"
        className="tokens"
        rows={keys}
        id={(row) => row.id}
        nameOf={(row) => row.name}
        columns={columns}
        empty={
          <Empty sketch="keys" title="No GPG keys yet" action={generate}>
            Sign releases and check that a file really came from you.
          </Empty>
        }
      />
      <GenerateKey
        open={generating}
        onClose={() => setGenerating(false)}
        hasDefault={keys.some((row) => row.isDefault)}
      />
      <ImportKey open={importing} onClose={() => setImporting(false)} />
      <SignWithKey signer={signer} onClose={() => setSigner(null)} />
      <VerifySignature open={verifying} onClose={() => setVerifying(false)} />
      <QuickForm
        open={trusting !== null}
        onClose={() => setTrusting(null)}
        title={`How far to trust ${trusted?.name}`}
        submit="Save"
        start={() => ({ trust: trusting?.trust ?? "full" })}
        fields={[
          {
            id: "trust",
            label: "Trust",
            as: "pick",
            options: TRUST,
            hint: "Tools that check signatures use this.",
          },
        ]}
        onSave={async ({ trust }) =>
          !!trusting &&
          (await act(() => setGpgTrust({ data: { id: trusting.id, trust: trust as GpgTrust } }), {
            done: "Saved",
          })) !== false
        }
      />
      {question}
    </Page>
  );
}
