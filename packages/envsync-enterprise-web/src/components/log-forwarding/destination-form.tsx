import { type FormField, QuickForm, required } from "@shell/components/ui/quick-form";
import { toast } from "@shell/components/ui/toast";
import { useAct } from "@shell/lib/use-shell";

import { addDestination, type Destination, updateDestination } from "../../data/log-forwarding.functions";
import {
  addressProblem,
  blankDestination,
  type DestinationForm,
  headersProblem,
  tools,
  usesForward,
  usesHttp,
} from "./destinations";

const ONCE = "Never shown again.";

const fields: FormField<DestinationForm>[] = [
  {
    id: "kind",
    label: "Tool",
    as: "pick",
    half: true,
    options: tools,
    then: () => ({ url: "", key: "", user: "", password: "", headers: "" }),
  },
  {
    id: "name",
    label: "Name",
    half: true,
    placeholder: "Security team",
    check: required("name", "Give it a name."),
  },
  {
    id: "key",
    label: "API key",
    as: "secret",
    half: true,
    show: (form) => form.kind === "datadog",
    hint: ONCE,
    check: required("key", "Paste the key."),
  },
  {
    id: "site",
    label: "Site",
    as: "code",
    half: true,
    show: (form) => form.kind === "datadog",
    hint: "The part after app. in your Datadog address.",
    check: required("site", "Usually datadoghq.com."),
  },
  {
    id: "how",
    label: "How Fluentd listens",
    as: "tabs",
    show: (form) => form.kind === "fluentd",
    options: [
      { value: "forward", label: "Forward" },
      { value: "http", label: "Web address" },
    ],
  },
  {
    id: "host",
    label: "Host",
    as: "code",
    half: true,
    show: usesForward,
    placeholder: "logs.company.internal",
    check: required("host", "Where does Fluentd run?"),
  },
  {
    id: "port",
    label: "Port",
    as: "number",
    half: true,
    show: usesForward,
    check: ({ port }) => (!Number(port) || Number(port) > 65535) && "Use a number up to 65535.",
  },
  {
    id: "url",
    label: "Collector address",
    as: "code",
    show: (form) => form.kind === "sumo-logic",
    placeholder: "https://",
    hint: "Sumo Logic puts the key inside this address, so treat it like one.",
    check: addressProblem,
  },
  {
    id: "url",
    label: "Address",
    as: "code",
    show: (form) => ["splunk", "otlp"].includes(form.kind) || usesHttp(form),
    placeholder: "https://",
    hint: ({ kind }) => kind === "otlp" && "EnvSync adds /v1/logs to the end when it isn't there.",
    check: addressProblem,
  },
  {
    id: "tag",
    label: "Tag",
    as: "code",
    show: (form) => form.kind === "fluentd",
    check: required("tag", "Usually envsync.audit."),
  },
  {
    id: "key",
    label: "Token",
    as: "secret",
    show: (form) => form.kind === "splunk",
    hint: ONCE,
    check: required("key", "Paste the token."),
  },
  { id: "user", label: "User", as: "code", half: true, show: usesHttp, hint: "Optional." },
  { id: "password", label: "Password", as: "secret", half: true, show: usesHttp, hint: "Optional." },
  {
    id: "key",
    label: "Authorization",
    as: "secret",
    show: (form) => form.kind === "otlp",
    placeholder: "Basic …",
    hint: `Optional. ${ONCE}`,
  },
  {
    id: "headers",
    label: "Headers",
    as: "area",
    show: (form) => usesHttp(form) || form.kind === "otlp",
    placeholder: "Name: value",
    hint: "Optional. One on each line.",
    check: (form) => headersProblem(form.headers),
  },
  {
    id: "list",
    label: "Send as a list",
    as: "switch",
    show: usesHttp,
    hint: "Turn it off to send each line by itself.",
  },
];

export function DestinationForm({ open, onClose }: { open: boolean; onClose: () => void }) {
  const act = useAct();
  const save = async (form: DestinationForm) => {
    const name = form.name.trim();
    const problem = await act(() => addDestination({ data: form }));
    if (problem === false) return false;
    if (problem === null) toast.success(`${name} got a test event`);
    else toast.error(`${name} is added, but the test didn't arrive`, { description: problem });
  };
  return (
    <QuickForm
      open={open}
      onClose={onClose}
      title="Add destination"
      submit="Add and send a test"
      note="You can't change a key or an address later. To use a new one, delete the destination and add it again."
      start={() => blankDestination}
      fields={fields}
      onSave={save}
    />
  );
}

export function RenameDestination({ row, onClose }: { row: Destination | null; onClose: () => void }) {
  const act = useAct();
  return (
    <QuickForm
      open={!!row}
      onClose={onClose}
      title={`Rename ${row?.name}`}
      submit="Save"
      note="Only the name can change. For a new key or address, delete it and add it again."
      start={() => ({ name: row?.name ?? "" })}
      fields={[{ id: "name", label: "Name", check: required("name", "Give it a name.") }]}
      onSave={({ name }) =>
        act(() => updateDestination({ data: { id: row!.id, name: name.trim() } }), { done: "Saved" })
      }
    />
  );
}
