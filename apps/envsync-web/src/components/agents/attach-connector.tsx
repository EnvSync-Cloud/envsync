import { useState } from "react";

import { ServiceMark } from "@/components/brand/service-mark";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextField } from "@/components/ui/fields";
import { Badge } from "@/components/ui/marks";
import { Pick, Segments } from "@/components/ui/pick";
import { useForm } from "@/components/ui/quick-form";
import { Note, Skeleton } from "@/components/ui/states";
import { toast } from "@/components/ui/toast";
import { attachConnector, type Auth, loadCatalog, type Preset, type Transport } from "@/data/connectors.functions";
import { useLoaded } from "@/lib/use-loaded";
import { useAct } from "@/lib/use-shell";

import { type ConnectorForm, formOf, OWN, problemsOf, toConnector } from "./connector-form";
import { ConnectorPicker } from "./connector-picker";

const NOTES: Record<Auth, string> = {
  app: "Make an app at the service first, then paste its ID and secret here. People sign in after you attach it.",
  signin: "Nothing to paste. You sign in at the service after you attach it.",
  none: "This one is open, so there is nothing to paste.",
  key: "EnvSync locks the key away and never shows it again.",
};
const KEY = { value: "key", label: "With a key" };
/** An API always needs one of these. The API takes no app of your own for an MCP server. */
const WAYS = {
  api: [KEY, { value: "app", label: "With your own app" }],
  mcp: [KEY, { value: "none", label: "It is open" }],
};
const HINTS: Record<string, string> = { project_ref: "It is in your Supabase project's address." };

type Props = { group: string; open: boolean; onClose: () => void };

export function AttachConnector({ group, open, onClose }: Props) {
  const act = useAct();
  const catalog = useLoaded(open ? "catalog" : null, 0, () => loadCatalog());
  const [picked, setPicked] = useState<Preset | "own" | null>(null);
  const { form, set, tried, setTried } = useForm(open, () => OWN);
  const preset = picked === "own" ? null : picked;
  const wrong = problemsOf(form, preset);

  const pick = (next: Preset | "own" | null) => {
    setPicked(next);
    setTried(false);
    if (next) set(next === "own" ? OWN : formOf(next));
  };
  const close = () => {
    onClose();
    // The dialog fades out first, still showing what was picked.
    setTimeout(() => setPicked(null), 200);
  };
  const submit = async () => {
    setTried(true);
    if (Object.values(wrong).some(Boolean)) return false;
    const made = await act(() => attachConnector({ data: { group, connector: toConnector(form, preset) } }));
    if (made === false) return false;
    toast.success(`${form.name.trim()} attached`, {
      description: made.ready ? undefined : "Sign in to it on this page to finish.",
    });
  };

  return (
    <FormDialog
      open={open}
      onClose={close}
      wide
      title={picked ? `Attach ${preset?.name ?? "your own"}` : "Attach connector"}
      note={picked ? NOTES[form.auth] : `For agents in ${group}.`}
      submit={picked ? "Attach" : undefined}
      secondary={
        picked && (
          <Button icon="Back" look="ghost" onClick={() => pick(null)}>
            All connectors
          </Button>
        )
      }
      onSubmit={submit}
    >
      {picked ? (
        <Fields form={form} set={set} preset={preset} wrong={tried ? wrong : {}} />
      ) : catalog.problem ? (
        <Note icon="Warn" tone="bad" action={<Button onClick={catalog.retry}>Try again</Button>}>
          {catalog.problem}
        </Note>
      ) : catalog.data ? (
        <ConnectorPicker presets={catalog.data} onPick={pick} />
      ) : (
        <Skeleton rows={6} />
      )}
    </FormDialog>
  );
}

type FieldsProps = {
  form: ConnectorForm;
  set: (change: Partial<ConnectorForm>) => void;
  preset: Preset | null;
  wrong: Record<string, string | false>;
};

function Fields({ form, set, preset, wrong }: FieldsProps) {
  const { kind, auth, answers } = form;
  const mcp = kind === "mcp";
  const asks = preset?.asks ?? [];
  return (
    <>
      {!preset && <OwnFields form={form} set={set} wrong={wrong} />}
      {asks.map(({ id, label, placeholder }, index) => (
        <TextField
          key={id}
          label={label}
          mono
          autoFocus={!index}
          value={answers[id] ?? ""}
          onChange={(answer) => set({ answers: { ...answers, [id]: answer } })}
          placeholder={placeholder}
          hint={HINTS[id]}
          error={wrong[id]}
        />
      ))}
      {auth === "app" && (
        <TextField
          label="Client ID"
          mono
          value={form.client}
          onChange={(client) => set({ client })}
          error={wrong.client}
        />
      )}
      {(auth === "key" || auth === "app") && (
        <TextField
          label={auth === "app" ? "Client secret" : "Key"}
          mono
          type="password"
          autoComplete="new-password"
          autoFocus={!!preset && !asks.length}
          value={form.secret}
          onChange={(secret) => set({ secret })}
          error={wrong.secret}
        />
      )}
      {preset && (auth === "signin" || auth === "none") && (
        <div className="lines">
          <div>
            <ServiceMark name={preset.name} brand={preset.brand} />
            <span className="grow">
              <span>{preset.name}</span>
              <small>{preset.host}</small>
            </span>
            <Badge>{auth === "none" ? "Open to all" : "You sign in"}</Badge>
          </div>
        </div>
      )}
      <details className="fold" open={!preset || undefined}>
        <summary>More settings</summary>
        <div>
          {preset && !asks.length && (
            <TextField
              label="Address"
              mono
              value={form.address}
              onChange={(address) => set({ address })}
              error={wrong.address}
            />
          )}
          {mcp && (
            <Field label="How it sends messages">
              <Pick
                label="How it sends messages"
                value={form.transport}
                onPick={(transport) => set({ transport: transport as Transport })}
                options={[
                  { value: "streamable-http", label: "Streamable HTTP" },
                  { value: "sse", label: "Server-sent events" },
                ]}
              />
            </Field>
          )}
          {auth === "key" && (
            <TextField
              label="Header"
              mono
              value={form.header}
              onChange={(header) => set({ header })}
              hint="Where the key goes in each call."
            />
          )}
          {!mcp && (
            <TextField
              label="Variable name"
              mono
              value={form.into}
              onChange={(into) => set({ into })}
              placeholder="API_KEY"
              hint="The agent's command finds the key under this name. Leave it empty to only add it to web calls."
            />
          )}
          {mcp && auth !== "key" && (
            <p className="dim">Nothing about this server is added to the agent's variables.</p>
          )}
        </div>
      </details>
    </>
  );
}

function OwnFields({ form, set, wrong }: Omit<FieldsProps, "preset">) {
  const { kind, auth } = form;
  return (
    <>
      <Segments
        label="Kind"
        value={kind}
        onPick={(next) => set({ kind: next, auth: "key" })}
        options={[
          { value: "api", label: "API" },
          { value: "mcp", label: "MCP server" },
        ]}
      />
      <div className="pair">
        <TextField
          label="Name"
          autoFocus
          value={form.name}
          onChange={(name) => set({ name })}
          placeholder="Our wiki"
          error={wrong.name}
        />
        <Field label="How it signs in">
          <Pick
            label="How it signs in"
            value={auth}
            onPick={(next) => set({ auth: next as Auth })}
            options={WAYS[kind]}
          />
        </Field>
      </div>
      <TextField
        label="Address"
        mono
        value={form.address}
        onChange={(address) => set({ address })}
        placeholder={kind === "mcp" ? "https://mcp.company.com/mcp" : "api.company.com"}
        hint={
          kind === "mcp"
            ? "It has to be on the public internet and start with https://"
            : "The name only, without https://"
        }
        error={wrong.address}
      />
      {auth === "app" && (
        <>
          <TextField
            label="Sign-in page"
            mono
            value={form.authorizeUrl}
            onChange={(authorizeUrl) => set({ authorizeUrl })}
            placeholder="https://company.com/oauth/authorize"
            error={wrong.authorizeUrl}
          />
          <TextField
            label="Token address"
            mono
            value={form.tokenUrl}
            onChange={(tokenUrl) => set({ tokenUrl })}
            placeholder="https://company.com/oauth/token"
            error={wrong.tokenUrl}
          />
          <TextField
            label="Permissions"
            mono
            value={form.scopes}
            onChange={(scopes) => set({ scopes })}
            placeholder="read write"
            hint="Optional. The service's own names for them, with spaces between."
          />
        </>
      )}
    </>
  );
}
