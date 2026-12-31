import { extraPages } from "@enterprise-modules";
import { Suspense, use } from "react";

import { usePlaceOptions } from "@/components/brand/place-name";
import { Choice } from "@/components/ui/check";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextField } from "@/components/ui/fields";
import { Pick, Segments } from "@/components/ui/pick";
import { useForm } from "@/components/ui/quick-form";
import { Skeleton } from "@/components/ui/states";
import { issueCertificate, type NewKey } from "@/data/certificates.functions";
import type { Colleague } from "@/data/projects.functions";
import type { Environment } from "@/data/session.functions";
import { useAct, useShell } from "@/lib/use-shell";

export const VALID_FOR = [
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
];
const SERVICE_NAME = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
/** An open source server can't renew by itself, or have an authority per environment. */
export const ENTERPRISE = extraPages.length > 0;

function renewalWords(renews: boolean, signs: boolean, env: Environment | undefined) {
  if (!signs) return "This needs an authority for the environment. Make one from the page's menu first.";
  if (!renews) return "You issue a new one yourself before this one ends.";
  return (
    <>
      30 days before it ends, EnvSync makes a new certificate and a new key. It saves them as the secrets{" "}
      <code>ENVSYNC_TLS_CERT</code> and <code>ENVSYNC_TLS_KEY</code> in {env?.name ?? "its environment"}.
      {env?.isProtected &&
        " That environment is protected, so it becomes a change request someone approves."}
    </>
  );
}

type Props = {
  open: boolean;
  onClose: () => void;
  people: Promise<Colleague[]>;
  /** Email addresses that already have a certificate. */
  taken: string[];
  /** Environments with their own authority. The API can't issue for any other one. */
  signing: string[];
  onIssued: (issued: NewKey) => void;
};

export function IssueCertificate({ open, onClose, people, taken, signing, onIssued }: Props) {
  const { projects } = useShell();
  const places = usePlaceOptions();
  const act = useAct();
  const { form, set, tried, setTried } = useForm(open, () => ({
    kind: "service" as "service" | "person",
    email: "",
    name: "",
    others: "",
    days: "90",
    project: projects[0]?.id ?? "",
    env: projects[0]?.environments[0]?.id ?? "",
    renews: ENTERPRISE,
  }));
  const service = form.kind === "service";
  const env = projects
    .find((one) => one.id === form.project)
    ?.environments.find((one) => one.id === form.env);

  const signs = signing.includes(form.env);
  const renews = form.renews && signs;

  const wrong = {
    email: !service && !form.email && "Pick a person.",
    name: service && !SERVICE_NAME.test(form.name.trim()) && "Use a name like api.company.internal.",
    project: service && !form.project && "Pick the project it belongs to.",
  };

  const submit = async () => {
    setTried(true);
    if (Object.values(wrong).some(Boolean)) return false;
    const issued = await act(() =>
      issueCertificate({
        data: service
          ? {
              kind: "service",
              name: form.name.trim().toLowerCase(),
              otherNames: form.others.split(/[\s,]+/).filter(Boolean),
              days: Number(form.days),
              project: form.project,
              env: signs ? form.env : "",
              renews,
            }
          : { kind: "person", email: form.email },
      }),
    );
    if (issued === false) return false;
    onIssued(issued);
  };

  return (
    <FormDialog open={open} onClose={onClose} title="Issue certificate" submit="Issue" onSubmit={submit}>
      <Segments
        label="For"
        value={form.kind}
        onPick={(kind) => set({ kind })}
        options={[
          { value: "service", label: "A service" },
          { value: "person", label: "A person" },
        ]}
      />
      {service ? (
        <>
          <TextField
            label="Name"
            mono
            autoFocus
            value={form.name}
            placeholder="api.company.internal"
            onChange={(name) => set({ name })}
            error={tried && wrong.name}
          />
          <TextField
            label="Other names"
            mono
            value={form.others}
            placeholder="api-2.company.internal, api-3.company.internal"
            onChange={(others) => set({ others })}
            hint="Optional. Put commas between them."
          />
          <div className="pair">
            <Field label="Project" error={tried && wrong.project}>
              <Pick
                label="Project"
                value={form.project}
                placeholder={projects.length ? "Pick one" : "Create a project first"}
                disabled={!projects.length}
                onPick={(project) => set({ project, env: places.environments(project)[0]?.value ?? "" })}
                options={places.projects}
              />
            </Field>
            <Field label="Environment" hint={env && !signs && "It has no authority of its own, so the certificate is for the whole project."}>
              <Pick
                label="Environment"
                value={form.env}
                placeholder="Pick one"
                disabled={!form.project}
                onPick={(next) => set({ env: next })}
                options={places.environments(form.project)}
              />
            </Field>
          </div>
          <Field label="Valid for">
            <Pick label="Valid for" value={form.days} onPick={(days) => set({ days })} options={VALID_FOR} />
          </Field>
          {ENTERPRISE && (
            <Choice
              as="switch"
              checked={renews}
              disabled={!signs}
              onChange={(renews) => set({ renews })}
              label="Renew by itself"
              hint={renewalWords(renews, signs, env)}
            />
          )}
        </>
      ) : (
        <Suspense fallback={<Skeleton rows={1} />}>
          <PersonField
            people={people}
            taken={taken}
            value={form.email}
            onPick={(email) => set({ email })}
            error={tried && wrong.email}
          />
        </Suspense>
      )}
    </FormDialog>
  );
}

type PersonProps = {
  people: Promise<Colleague[]>;
  taken: string[];
  value: string;
  onPick: (email: string) => void;
  error: string | false;
};

function PersonField({ people, taken, value, onPick, error }: PersonProps) {
  const free = use(people).filter((one) => !taken.includes(one.email));
  return (
    <Field label="Person" error={error}>
      <Pick
        label="Person"
        value={value}
        placeholder={free.length ? "Pick someone" : "Everyone has one"}
        disabled={!free.length}
        onPick={onPick}
        options={free.map((one) => ({ value: one.email, label: one.name, hint: one.email }))}
      />
    </Field>
  );
}
