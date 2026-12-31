import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { Gate, GateSteps } from "@/components/gate/gate";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/fields";
import { toast } from "@/components/ui/toast";
import { beginLogin, loadSetup, setUp } from "@/data/entry.functions";
import { isEmail, PASSWORD_HINT, passwordProblem } from "@/lib/account";
import { AppError, messageOf } from "@/lib/app-error";
import { leave } from "@/lib/leave";
import { useBusy } from "@/lib/use-busy";

export const Route = createFileRoute("/setup")({
  staticData: { title: "Set up EnvSync" },
  loader: () => loadSetup(),
  component: Setup,
});

function Setup() {
  const { needsToken } = Route.useLoaderData();
  const navigate = Route.useNavigate();
  const [step, setStep] = useState(0);
  const [form, setForm] = useState({ organization: "", token: "", name: "", email: "", password: "" });
  const [tried, setTried] = useState(false);
  const [tokenRefused, setTokenRefused] = useState(false);
  const [busy, run] = useBusy();
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change });

  const go = (to: number) => {
    setTried(false);
    setStep(to);
  };
  const organizationProblem = !form.organization.trim() && "Give it a name.";
  const tokenProblem = needsToken && !form.token.trim() && "Paste the setup token.";
  const nameProblem = !form.name.trim() && "Type your name.";
  const emailProblem = !isEmail(form.email) && "That doesn't look like an email address.";
  const weak = passwordProblem(form.password);

  const signIn = async (email?: string) => {
    try {
      await leave(await beginLogin({ data: email ? { email } : {} }));
    } catch (error) {
      // `/login` during a first visit comes back here, so a failed start stays on this page.
      toast.error("Sign-in didn't start", { description: messageOf(error) });
    }
  };
  const finish = async () => {
    const email = form.email.trim();
    try {
      await setUp({
        data: {
          organization: form.organization.trim(),
          token: form.token.trim(),
          name: form.name.trim(),
          email,
          password: form.password,
        },
      });
    } catch (error) {
      if (error instanceof AppError && error.code === "SETUP_TOKEN_INVALID") {
        setTokenRefused(true);
        return go(0);
      }
      if (error instanceof AppError && error.code === "FIRST_VISIT_COMPLETE") {
        toast.error("Someone has already set up this server", { description: "Sign in instead." });
        return navigate({ to: "/login", replace: true });
      }
      return toast.error("Setup didn't finish", { description: messageOf(error) });
    }
    await signIn(email);
  };
  const submit = () => {
    setTried(true);
    if (step === 0) {
      if (!organizationProblem && !tokenProblem) go(1);
      return;
    }
    if (!nameProblem && !emailProblem && !weak) void run(finish);
  };

  return (
    <Gate
      title={step === 0 ? "Name your organization" : "Who are you?"}
      note={
        step === 0
          ? "It holds your projects and people. You can change it later."
          : "You become its first admin."
      }
      onSubmit={submit}
      foot={
        step === 0 ? (
          <>
            Already set up?{" "}
            <button type="button" disabled={busy} onClick={() => void run(() => signIn())}>
              Sign in
            </button>
          </>
        ) : (
          <button type="button" disabled={busy} onClick={() => go(0)}>
            Back
          </button>
        )
      }
    >
      <GateSteps step={step} of={2} />
      {step === 0 ? (
        <>
          <TextField
            label="Organization"
            autoFocus
            name="organization"
            value={form.organization}
            placeholder="Kettle Studio"
            onChange={(organization) => set({ organization })}
            error={tried && organizationProblem}
          />
          {needsToken && (
            <TextField
              label="Setup token"
              type="password"
              mono
              name="token"
              value={form.token}
              hint="Whoever installed EnvSync has it, as ENVSYNC_SETUP_TOKEN."
              onChange={(token) => {
                setTokenRefused(false);
                set({ token });
              }}
              error={tokenRefused ? "That isn't this server's setup token." : tried && tokenProblem}
            />
          )}
        </>
      ) : (
        <>
          <TextField
            label="Your name"
            autoFocus
            autoComplete="name"
            name="name"
            value={form.name}
            onChange={(name) => set({ name })}
            error={tried && nameProblem}
          />
          <TextField
            label="Email"
            type="email"
            inputMode="email"
            autoComplete="username"
            name="email"
            value={form.email}
            onChange={(email) => set({ email })}
            error={tried && emailProblem}
          />
          <TextField
            label="Password"
            type="password"
            autoComplete="new-password"
            name="password"
            value={form.password}
            hint={PASSWORD_HINT}
            onChange={(password) => set({ password })}
            error={tried && weak}
          />
        </>
      )}
      <Button type="submit" look="main" busy={busy && "Setting up…"}>
        {step === 0 ? "Continue" : "Finish and sign in"}
      </Button>
    </Gate>
  );
}
