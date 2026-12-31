import { Note } from "@shell/components/ui/states";
import { type FormField, QuickForm, required } from "@shell/components/ui/quick-form";
import { toast } from "@shell/components/ui/toast";
import type { Project } from "@shell/data/session.functions";
import { count } from "@shell/lib/format";
import { useAct } from "@shell/lib/use-shell";

import { type Connection, type PlaceForm, savePlace } from "../../data/integrations.functions";
import { arrivesAs, type Place } from "./places";
import {
  findService,
  keepsOldValues,
  replacesEverything,
  type Service,
  serviceName,
  services,
} from "./services";

export const NEVER_REMOVES =
  "A send adds and updates keys. It never removes one, so a key you delete here stays in the other service until you delete it there.";

type KeyCounts = Record<string, { variables: number | null; secrets: number | null }>;

type PlaceDialogProps = {
  open: boolean;
  onClose: () => void;
  project: Project;
  places: Place[];
  connections: Connection[];
  counts: KeyCounts;
  editing: Place | null;
  onAdded: (service: string) => void;
};

export function PlaceDialog(props: PlaceDialogProps) {
  const { open, onClose, project, places, connections, counts, editing, onAdded } = props;
  const act = useAct();
  const serviceOf = ({ connectionId }: PlaceForm) =>
    findService(editing?.service ?? connections.find((one) => one.id === connectionId)?.service);

  const fields: FormField<PlaceForm>[] = [
    {
      id: "env",
      label: "From",
      as: "pick",
      half: true,
      show: () => !editing,
      options: project.environments.map((env) => ({
        value: env.id,
        label: env.name,
        color: env.color,
        protected: env.isProtected,
      })),
      check: required("env", "Pick an environment."),
    },
    {
      id: "connectionId",
      label: "To",
      as: "pick",
      half: true,
      show: () => !editing,
      options: connections.map((one) => ({ value: one.id, label: one.name, hint: serviceName(one.service) })),
    },
    {
      id: "target",
      label: "Name there",
      as: "code",
      half: true,
      hint: (form) => serviceOf(form)?.hint,
      check: (form) => {
        const target = form.target.trim();
        if (!target) return "Say where they should land.";
        const repository = serviceOf(form)?.id === "github";
        return repository && !/^[^/\s]+\/[^/\s]+$/.test(target) && "Write it as owner/repo.";
      },
    },
    ...REMOTES.map(remoteField(serviceOf)),
    {
      id: "folder",
      label: "Folder there",
      as: "code",
      half: true,
      show: (form) => !!serviceOf(form)?.folder,
      placeholder: "/shop",
      hint: (form) => serviceOf(form)?.folder === "optional" && "Optional.",
      check: (form) =>
        serviceOf(form)?.folder === "needed" && !form.folder.trim().startsWith("/") && "Start with /",
    },
    {
      id: "prefix",
      label: "Start of each name",
      as: "code",
      half: true,
      placeholder: "SHOP",
      hint: ({ prefix }) =>
        prefix.trim()
          ? `DATABASE_URL arrives as ${arrivesAs(prefix, "DATABASE_URL")}.`
          : "Optional. Keeps them apart from what is there already.",
    },
  ];

  const save = async (form: PlaceForm) => {
    const service = serviceOf(form)!;
    const next = {
      ...form,
      remote: service.remote ? form.remote.trim() : "",
      folder: service.folder ? form.folder.trim() : "",
    };
    const taken = places.some(
      (place) =>
        place.id !== editing?.id &&
        place.connectionId === next.connectionId &&
        place.target === next.target.trim() &&
        place.remote === next.remote &&
        place.folder === next.folder,
    );
    if (taken) {
      toast.error("That place already gets values from this project");
      return false;
    }
    const saved = await act(
      () => savePlace({ data: { ...next, projectId: project.id, service: service.id, place: editing ?? undefined } }),
      { done: editing ? "Saved" : undefined },
    );
    if (saved === false) return false;
    if (!editing) onAdded(service.id);
  };

  return (
    <QuickForm<PlaceForm>
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${editing.target}` : `Send ${project.name} somewhere`}
      submit={editing ? "Save" : "Add and send"}
      wide
      start={() => ({
        connectionId: editing?.connectionId ?? connections[0]?.id ?? "",
        env: editing?.env ?? "",
        target: editing?.target ?? "",
        remote: editing?.remote ?? "",
        folder: editing?.folder ?? "",
        prefix: editing?.prefix ?? "",
      })}
      fields={fields}
      onSave={save}
    >
      {(form) => (
        <WhatIsSent
          project={project}
          envId={form.env}
          counts={counts}
          service={serviceOf(form)?.id ?? ""}
          editing={!!editing}
          others={places.filter((place) => place.on && place.id !== editing?.id)}
        />
      )}
    </QuickForm>
  );
}

type ServiceOf = (form: PlaceForm) => Service | undefined;
type Remote = NonNullable<Service["remote"]>;

/** The second part of the address, in each way a service asks for it. */
const REMOTES = services
  .flatMap(({ remote }) => remote ?? [])
  .filter((remote, index, all) => all.findIndex(({ label }) => label === remote.label) === index);

const remoteField =
  (serviceOf: ServiceOf) =>
  ({ label, placeholder, optional }: Remote): FormField<PlaceForm> => ({
    id: "remote",
    label,
    as: "code",
    half: true,
    show: (form) => serviceOf(form)?.remote?.label === label,
    placeholder,
    hint: optional && "Optional.",
    check: optional ? undefined : required("remote", "Name the part that gets them."),
  });

type WhatIsSentProps = {
  project: Project;
  envId: string;
  counts: KeyCounts;
  service: string;
  editing: boolean;
  others: Place[];
};

function WhatIsSent({ project, envId, counts, service, editing, others }: WhatIsSentProps) {
  const env = project.environments.find((one) => one.id === envId);
  if (!env) return null;
  const { variables, secrets } = counts[env.id] ?? {};
  if (project.secrets && !project.managed && secrets !== 0) {
    return (
      <Note icon="Lock" tone="warn">
        {env.name} has secrets that only you can open, so EnvSync can't send it.
      </Note>
    );
  }
  const keys = variables == null || secrets == null ? "the keys" : count(variables + secrets, "key");
  const along = others.filter((place) => place.service === service);
  return (
    <>
      <Note icon={env.isProtected ? "Warn" : "Sync"} tone={env.isProtected ? "warn" : undefined}>
        All {keys} in {env.name}, variables and secrets, are sent{" "}
        {editing ? "when you press Send now" : "once now, and later when you press Send now"}.
        {env.isProtected &&
          " It is protected here, but anyone with access to the other service can read them there."}
      </Note>
      {!editing && along.length > 0 && (
        <Note icon="Sync">
          {serviceName(service)} is sent to as a whole, so{" "}
          {along.length === 1 ? along[0]!.target : count(along.length, "other place")} gets its latest values too.
        </Note>
      )}
      {keepsOldValues(service) && (
        <Note icon="Warn" tone="warn">
          {serviceName(service)} keeps a value it already has. New keys arrive, but a changed value has to be
          changed there by hand.
        </Note>
      )}
      {replacesEverything(service) && (
        <Note icon="Warn" tone="warn">
          Azure replaces all of the app's settings with these. Settings that are only in Azure are lost.
        </Note>
      )}
      <p className="dim">{NEVER_REMOVES}</p>
    </>
  );
}
