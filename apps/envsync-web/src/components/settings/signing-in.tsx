import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";

import { Button } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { QuickForm, required } from "@/components/ui/quick-form";
import { Section } from "@/components/ui/states";
import {
  beginAuthenticator,
  sendResetLink,
  setPassword,
  type SignIn,
  turnOffAuthenticator,
} from "@/data/account.functions";
import { formatNumber } from "@/lib/format";
import { useBusy } from "@/lib/use-busy";
import { useAct, useShell } from "@/lib/use-shell";

import { AuthenticatorDialog, type AuthenticatorSetup } from "./authenticator-dialog";

type LineProps = { icon: IconName; name: string; about: ReactNode; children?: ReactNode };

export const Line = ({ icon, name, about, children }: LineProps) => (
  <div>
    <Icon name={icon} />
    <span className="grow">
      <span title={name}>{name}</span>
      <small>{about}</small>
    </span>
    {children}
  </div>
);

type SigningInProps = {
  /** Undefined while it loads, and null when the sign-in service didn't answer. */
  signIn: SignIn | null | undefined;
  /** How many keys this person made, or null for someone who can't manage keys. */
  apiKeys: number | null;
};

export function SigningIn({ signIn, apiKeys }: SigningInProps) {
  const { me } = useShell();
  const act = useAct();
  const navigate = useNavigate();
  const [busy, run] = useBusy();
  const [open, setOpen] = useState<"password" | "turn-off" | null>(null);
  const [setup, setSetup] = useState<AuthenticatorSetup | null>(null);
  const close = () => setOpen(null);
  const missing = signIn === null ? "Couldn't load. Try again in a minute." : "Loading…";

  const startSetup = () =>
    run(async () => {
      const started = await act(() => beginAuthenticator());
      if (started !== false) setSetup(started);
    });
  const sendLink = () =>
    run(() =>
      act(() => sendResetLink(), { done: "Reset link sent", description: `It went to ${me.email}.` }),
    );

  return (
    <Section title="Signing in">
      <div className="lines">
        <Line
          icon="Secret"
          name="Password"
          about={
            !signIn
              ? missing
              : signIn.password
                ? `We send a link to ${me.email}`
                : "You sign in with your company account and have no password"
          }
        >
          {signIn &&
            (signIn.password ? (
              <Button disabled={busy} onClick={sendLink}>
                Send reset link
              </Button>
            ) : (
              <Button onClick={() => setOpen("password")}>Set password</Button>
            ))}
        </Line>
        <Line
          icon="Policy"
          name="Two-factor authentication"
          about={
            !signIn
              ? missing
              : signIn.authenticator
                ? "On, with an authenticator app"
                : "Asks for a code from your phone when you sign in"
          }
        >
          {signIn && (
            <Button disabled={busy} onClick={() => (signIn.authenticator ? setOpen("turn-off") : startSetup())}>
              {signIn.authenticator ? "Turn off" : "Set up"}
            </Button>
          )}
        </Line>
        {apiKeys !== null && (
          <button type="button" className="line" onClick={() => navigate({ to: "/settings/api-keys" })}>
            <Icon name="Key" />
            <span className="grow">
              <span>API keys</span>
              <small>{formatNumber(apiKeys)} made by you</small>
            </span>
            <Icon name="Next" />
          </button>
        )}
      </div>
      <AuthenticatorDialog setup={setup} onClose={() => setSetup(null)} />
      <QuickForm
        open={open === "turn-off"}
        onClose={close}
        title="Turn off two-factor authentication?"
        note="Your password alone will then be enough to sign in."
        submit="Turn off"
        start={() => ({ password: "" })}
        fields={[
          {
            id: "password",
            label: "Current password",
            as: "secret",
            check: required("password", "Type your current password."),
          },
        ]}
        onSave={async ({ password }) =>
          (await act(() => turnOffAuthenticator({ data: password }), {
            done: "Two-factor authentication is off",
          })) !== false
        }
      />
      <QuickForm
        open={open === "password"}
        onClose={close}
        title="Set password"
        note="You can then also sign in without your company account."
        submit="Set password"
        start={() => ({ password: "", again: "" })}
        fields={[
          {
            id: "password",
            label: "New password",
            as: "secret",
            hint: "Between 8 and 128 characters.",
            check: ({ password }) =>
              password.length < 8
                ? "Use at least 8 characters."
                : password.length > 128 && "Use 128 characters at most.",
          },
          {
            id: "again",
            label: "Type it again",
            as: "secret",
            check: ({ password, again }) => again !== password && "The two don't match.",
          },
        ]}
        onSave={async ({ password }) =>
          (await act(() => setPassword({ data: password }), { done: "Password set" })) !== false
        }
      />
    </Section>
  );
}
