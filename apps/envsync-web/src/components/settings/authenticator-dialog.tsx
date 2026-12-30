import { IconButton } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";
import { Field, TextField } from "@/components/ui/fields";
import { useForm } from "@/components/ui/quick-form";
import { confirmAuthenticator } from "@/data/account.functions";
import { copy } from "@/lib/copy";
import { useAct } from "@/lib/use-shell";

import { useKept } from "./use-kept";

export type AuthenticatorSetup = { picture: string; secret: string };

type AuthenticatorDialogProps = { setup: AuthenticatorSetup | null; onClose: () => void };

export function AuthenticatorDialog({ setup, onClose }: AuthenticatorDialogProps) {
  const open = setup !== null;
  const shown = useKept(open, setup);
  const act = useAct();
  const { form, set } = useForm(open, () => ({ code: "" }));
  const confirm = async () =>
    (await act(() => confirmAuthenticator({ data: form.code }), {
      done: "Two-factor authentication is on",
    })) !== false;
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Set up two-factor authentication"
      submit="Turn on"
      blocked={!/^\d{6}$/.test(form.code)}
      onSubmit={confirm}
    >
      <div className="scan">
        <img className="hdx-block" src={shown?.picture} alt="A code to scan" width={176} height={176} />
        <div>
          <div className="field">
            <h3>Scan this with your authenticator app</h3>
            <p>It gives you a new code every 30 seconds.</p>
          </div>
          <Field label="Can't scan it? Type this in your app">
            <span className="value-box">
              <code className="hdx-mask">{shown?.secret.replace(/(.{4})(?=.)/g, "$1 ")}</code>
              <IconButton
                icon="Copy"
                label="Copy the secret"
                onClick={() => shown && copy(shown.secret, "Secret")}
              />
            </span>
          </Field>
        </div>
      </div>
      <TextField
        label="Code from your app"
        mono
        autoFocus
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={form.code}
        onChange={(code) => set({ code: code.replace(/\D/g, "") })}
      />
    </FormDialog>
  );
}
