import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import {
  EnvironmentAuthorities,
  OwnAuthority,
  SignRequest,
} from "@/components/certificates/authority-forms";
import { CertificateGrid } from "@/components/certificates/certificate-grid";
import { ENTERPRISE, IssueCertificate } from "@/components/certificates/issue-certificate";
import { Button } from "@/components/ui/button";
import { Confirm, OnceDialog, useAsk } from "@/components/ui/dialog";
import { Field } from "@/components/ui/fields";
import { Menu } from "@/components/ui/menu";
import { Page } from "@/components/ui/page";
import { Pick } from "@/components/ui/pick";
import { Empty, Facts } from "@/components/ui/states";
import { toast } from "@/components/ui/toast";
import {
  type Certificate,
  loadCertificates,
  type NewKey,
  readAuthorityCertificate,
  readRevocationList,
  replaceCertificate,
  revokeCertificate,
  setRenewal,
  setUpAuthority,
} from "@/data/certificates.functions";
import { loadPeople } from "@/data/projects.functions";
import { accessOf } from "@/lib/access";
import { copyLater } from "@/lib/copy";
import { timeLeft } from "@/lib/format";
import { createSearch, useCreateDialog } from "@/lib/search";
import { useBusy } from "@/lib/use-busy";
import { useLast } from "@/lib/use-last";
import { useAccess, useAct, useShell } from "@/lib/use-shell";

export const Route = createFileRoute("/_app/settings/certificates")({
  staticData: { title: "Certificates" },
  validateSearch: createSearch,
  loader: async ({ parentMatchPromise }) => {
    const can = accessOf((await parentMatchPromise).loaderData!);
    if (!can.view || !can.certificates) return null;
    return { ...(await loadCertificates()), people: loadPeople() };
  },
  component: Certificates,
});

const REASONS = [
  { value: "0", label: "Unspecified" },
  { value: "1", label: "Key compromise" },
  { value: "3", label: "Affiliation changed" },
  { value: "4", label: "Superseded" },
  { value: "5", label: "Cessation of operation" },
];

function Certificates() {
  const data = Route.useLoaderData();
  const { org, projects } = useShell();
  const can = useAccess();
  const act = useAct();
  const navigate = useNavigate();
  const [ask, question] = useAsk();
  const [busy, run] = useBusy();
  const manages = can.admin || !!data?.manages;
  const authority = data?.authority;
  const [issuing, setIssuing] = useCreateDialog(manages && !!authority);
  const [form, setForm] = useState<"sign" | "envs" | "root" | null>(null);
  const [revoking, setRevoking] = useState<Certificate | null>(null);
  const revoked = useLast(revoking);
  const [reason, setReason] = useState("0");
  const [key, setKey] = useState<string | null>(null);

  const issued = ({ subject, key: made, waiting }: NewKey) => {
    if (waiting) {
      toast.success("Sent for approval", { description: "The certificate is made once someone approves it." });
    } else if (made) setKey(made);
    else toast.success(`${subject} has a certificate`);
  };
  const replace = async (certificate: Certificate, revokeOld: boolean, done: string) => {
    const made = await act(() => replaceCertificate({ data: { id: certificate.id, revokeOld } }), { done });
    if (made) setKey(made);
    return made !== false;
  };
  const close = () => setForm(null);

  const issue = manages && (
    <Button look="main" icon="Plus" onClick={() => setIssuing(true)}>
      Issue certificate
    </Button>
  );

  return (
    <Page
      title="Certificates"
      count={authority ? data?.certificates.length : undefined}
      allowed={data !== null}
      needs={can.certificates ? undefined : "Certificates aren't part of your plan."}
      actions={
        manages && (
          <>
            <Menu
              label="More ways to set up certificates"
              acts={[
                authority && { label: "Sign a request", icon: "Edit", run: () => setForm("sign") },
                authority &&
                  ENTERPRISE &&
                  can.admin && {
                    label: "Automatic certificates",
                    icon: "Sync",
                    run: () => navigate({ to: "/settings/automatic-certificates" as string }),
                  },
                authority &&
                  ENTERPRISE &&
                  projects.length > 0 && {
                    label: "One authority per environment",
                    icon: "Environment",
                    run: () => setForm("envs"),
                  },
                !authority &&
                  ENTERPRISE && {
                    label: "Use an authority you have",
                    icon: "Import",
                    run: () => setForm("root"),
                  },
                authority && {
                  label: "Copy our public certificate",
                  icon: "Copy",
                  run: () => copyLater(() => readAuthorityCertificate(), "Certificate"),
                },
              ]}
            />
            {authority && issue}
          </>
        )
      }
    >
      {authority && data ? (
        <>
          <div className="strip ca">
            <Facts
              facts={[
                ["Signed by", authority.subject],
                ["Serial", <code>{authority.serial}</code>],
                ["Expires", authority.expiresAt ? timeLeft(authority.expiresAt) : "Not known"],
                [
                  "Revocation list",
                  <Button
                    look="ghost"
                    icon="Copy"
                    onClick={() => copyLater(() => readRevocationList(), "Revocation list")}
                  >
                    Copy the list
                  </Button>,
                ],
              ]}
            />
          </div>
          <CertificateGrid
            certificates={data.certificates}
            manages={manages}
            onRenewal={({ id, renews }) =>
              act(() => setRenewal({ data: { id, renews: !renews } }), {
                done: renews ? "It won't renew by itself" : "It renews by itself, 30 days before it ends",
              })
            }
            onRenew={(certificate) => replace(certificate, false, `${certificate.subject} renewed`)}
            onRotate={(certificate) =>
              ask({
                title: `Rotate the key for ${certificate.subject}?`,
                body: "It gets a new key and a new certificate. The old one is revoked right away.",
                action: "Rotate",
                calm: true,
                run: () => replace(certificate, true, `${certificate.subject} has a new key`),
              })
            }
            onRevoke={(certificate) => {
              setReason("0");
              setRevoking(certificate);
            }}
            empty={
              <Empty sketch="keys" title="No certificates issued yet" action={issue}>
                Issue one for a person or a service, so each can prove who they are.
              </Empty>
            }
          />
          <IssueCertificate
            open={issuing}
            onClose={() => setIssuing(false)}
            people={data.people}
            taken={data.certificates
              .filter(({ kind, status }) => kind === "person" && status === "active")
              .map(({ subject }) => subject)}
            signing={data.envAuthorities.map(({ env }) => env)}
            onIssued={issued}
          />
        </>
      ) : (
        <Empty
          sketch="keys"
          title="No certificate authority yet"
          action={
            manages && (
              <Button
                look="main"
                busy={busy && "Working…"}
                onClick={() =>
                  run(async () => {
                    await act(() => setUpAuthority({ data: org.name }), {
                      done: "Your certificate authority is ready",
                    });
                  })
                }
              >
                Set it up
              </Button>
            )
          }
        >
          It signs the certificates your people and services use to prove who they are. EnvSync keeps the key.
        </Empty>
      )}
      <SignRequest open={form === "sign"} onClose={close} />
      <EnvironmentAuthorities open={form === "envs"} onClose={close} made={data?.envAuthorities ?? []} />
      <OwnAuthority open={form === "root"} onClose={close} />
      <Confirm
        open={revoking !== null}
        onClose={() => setRevoking(null)}
        title={`Revoke ${revoked?.subject}?`}
        action="Revoke"
        onConfirm={async () =>
          !!revoking &&
          (await act(() => revokeCertificate({ data: { serial: revoking.serial, reason: Number(reason) } }), {
            done: `${revoking.subject} revoked`,
          })) !== false
        }
      >
        <p>Anything that checks the revocation list stops trusting it. This cannot be undone.</p>
        <Field label="Reason">
          <Pick label="Reason" value={reason} onPick={setReason} options={REASONS} />
        </Field>
      </Confirm>
      <OnceDialog
        title="Save the private key now"
        note="It cannot be retrieved later."
        label="Private key"
        value={key}
        onClose={() => setKey(null)}
      />
      {question}
    </Page>
  );
}
