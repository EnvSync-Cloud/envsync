import type { ReactNode } from "react";

import { Grid, type GridColumn } from "@/components/ui/grid";
import { Badge, type Tone } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { toast } from "@/components/ui/toast";
import {
  type Certificate,
  type CertificateStatus,
  checkCertificate,
  readChain,
} from "@/data/certificates.functions";
import { copy, copyLater } from "@/lib/copy";
import { DAY, timeLeft } from "@/lib/format";
import { useAct, useShell } from "@/lib/use-shell";

import { ENTERPRISE } from "./issue-certificate";

const TONES: Record<CertificateStatus, Tone> = {
  active: "good",
  revoked: "bad",
  expired: "bad",
  superseded: "plain",
};
const KINDS = { person: "Person", service: "Service", request: "Signed request" };
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

const endsSoon = ({ status, renews, expiresAt }: Certificate) =>
  status === "active" && !renews && !!expiresAt && new Date(expiresAt).getTime() - Date.now() < 30 * DAY;

type Props = {
  certificates: Certificate[];
  manages: boolean;
  empty: ReactNode;
  onRenewal: (certificate: Certificate) => void;
  onRenew: (certificate: Certificate) => void;
  onRotate: (certificate: Certificate) => void;
  onRevoke: (certificate: Certificate) => void;
};

export function CertificateGrid(props: Props) {
  const { certificates, manages, empty, onRenewal, onRenew, onRotate, onRevoke } = props;
  const { projects } = useShell();
  const act = useAct();

  const check = async ({ serial, subject, status }: Certificate) => {
    const answer = await act(() => checkCertificate({ data: serial }));
    if (answer === false) return;
    if (answer === "good" && status !== "expired") {
      return toast.success(`${subject} is good`, { description: "Not revoked, and inside its dates." });
    }
    const word = answer === "good" ? "expired" : answer === "unknown" ? "not known" : answer;
    toast.error(`${subject} is ${word}`, { description: "Anything that checks will turn it away." });
  };

  const columns: GridColumn<Certificate>[] = [
    {
      id: "subject",
      label: "For",
      width: "minmax(180px, 1.4fr)",
      phone: "title",
      cell: ({ subject }) => (
        <span className="cut" title={subject}>
          {subject}
        </span>
      ),
    },
    {
      id: "type",
      label: "Type",
      width: "minmax(110px, 0.7fr)",
      phone: "meta",
      cell: ({ kind, project }) => (
        <span className="two">
          <span className="dim">{KINDS[kind]}</span>
          {project && <small>{projects.find((one) => one.id === project)?.name ?? "A deleted project"}</small>}
        </span>
      ),
    },
    {
      id: "serial",
      label: "Serial",
      width: "130px",
      cell: ({ serial }) => (
        <code className="cut dim" title={serial}>
          {serial}
        </code>
      ),
    },
    {
      id: "renews",
      label: "Renews itself",
      width: "110px",
      cell: ({ kind, status, renews }) => (
        <span className="dim">{status === "active" && kind === "service" && (renews ? "Yes" : "No")}</span>
      ),
    },
    {
      id: "ends",
      label: "Expires",
      width: "100px",
      cell: (row) => (
        <span className={endsSoon(row) ? "warn-text" : "dim"}>
          {row.expiresAt ? timeLeft(row.expiresAt) : "Not known"}
        </span>
      ),
    },
    {
      id: "status",
      label: "Status",
      width: "100px",
      phone: "side",
      cell: ({ status }) => <Badge tone={TONES[status]}>{capital(status)}</Badge>,
    },
    {
      id: "acts",
      label: "",
      width: "34px",
      align: "end",
      phone: "side",
      cell: (row) => {
        const live = manages && row.status === "active";
        const person = live && row.kind === "person";
        return (
          <Menu
            label={`More for ${row.subject}`}
            acts={[
              { label: "Copy serial", icon: "Copy", run: () => copy(row.serial, "Serial") },
              {
                label: "Copy with its chain",
                icon: "Certificate",
                run: () => copyLater(() => readChain({ data: row.id }), "Certificate and chain"),
              },
              { label: "Check it now", icon: "Approved", run: () => check(row) },
              // Without an environment there is nowhere to save the new key.
              live &&
                ENTERPRISE &&
                row.kind === "service" &&
                (row.renews || row.env !== null) && {
                  label: row.renews ? "Stop renewing itself" : "Renew by itself",
                  icon: "Time-boxed",
                  run: () => onRenewal(row),
                },
              person && { label: "Renew now", icon: "Sync", run: () => onRenew(row) },
              person && { label: "Rotate key", icon: "Key", run: () => onRotate(row) },
              live && { label: "Revoke", icon: "Trash", danger: true, line: true, run: () => onRevoke(row) },
            ]}
          />
        );
      },
    },
  ];
  return (
    <Grid
      label="Certificates"
      className="tokens"
      rows={certificates}
      id={(row) => row.id}
      nameOf={(row) => row.subject}
      columns={columns}
      empty={empty}
    />
  );
}
