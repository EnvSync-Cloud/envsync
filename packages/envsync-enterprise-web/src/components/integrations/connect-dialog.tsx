import { type FormField, QuickForm, required } from "@shell/components/ui/quick-form";
import { useAct } from "@shell/lib/use-shell";

import { type Connection, connectService, reconnectService } from "../../data/integrations.functions";
import { findService } from "./services";

type ConnectForm = Record<string, string>;

type ConnectDialogProps = {
  /** The service to connect, or null while the dialog is closed. */
  service: string | null;
  /** An existing connection that gets a new token. */
  again: Connection | null;
  onClose: () => void;
};

export function ConnectDialog({ service: chosen, again, onClose }: ConnectDialogProps) {
  const act = useAct();
  const service = findService(again?.service ?? chosen ?? undefined);
  const account = service?.account.filter((field) => !again || field.withToken) ?? [];

  const fields: FormField<ConnectForm>[] = [
    {
      id: "name",
      label: "Name",
      show: () => !again,
      placeholder: `Our ${service?.name}`,
      check: required("name", "Give it a name."),
    },
    ...account.map(
      ({ key, label, placeholder, hint, optional }): FormField<ConnectForm> => ({
        id: key,
        label,
        as: "code",
        placeholder,
        hint: hint ?? (optional && "Optional."),
        check: optional ? undefined : required(key, "This tells EnvSync where to look."),
      }),
    ),
    {
      id: "token",
      label: service?.token.label ?? "Access token",
      as: "secret",
      hint: "Locked away and never shown again.",
      check: required("token", "Paste it to connect."),
    },
  ];

  const save = async ({ name = "", token = "", ...values }: ConnectForm) => {
    if (again) {
      const done = `${again.name} is connected`;
      return (await act(() => reconnectService({ data: { id: again.id, account: values, token } }), { done })) !== false;
    }
    const saved = await act(() => connectService({ data: { service: service!.id, name, account: values, token } }), {
      done: `${name.trim()} is connected`,
      description: "Open a project's Integrations page to send values there.",
    });
    return saved !== false;
  };

  return (
    <QuickForm<ConnectForm>
      open={chosen !== null || again !== null}
      onClose={onClose}
      title={again ? `Connect ${again.name} again` : `Connect ${service?.name}`}
      submit="Connect"
      note="EnvSync tries it the first time you send something. If the token is wrong, that send fails and says so."
      start={() => Object.fromEntries(fields.map(({ id }) => [id, ""]))}
      fields={fields}
      onSave={save}
    />
  );
}
