import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { Gate } from "@/components/gate/gate";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/fields";
import { beginCompanyLogin, beginLogin, loadLogin } from "@/data/entry.functions";
import { isEmail } from "@/lib/account";
import { messageOf } from "@/lib/app-error";
import { leave } from "@/lib/leave";
import { useBusy } from "@/lib/use-busy";
import { track } from "@/telemetry/track";

const SLUG = "envsync_sso_slug";

export const Route = createFileRoute("/login")({
  staticData: { title: "Sign in to EnvSync" },
  validateSearch: (search: Record<string, unknown>): { sso?: "failed" } =>
    search.sso === "failed" ? { sso: "failed" } : {},
  loader: () => loadLogin(),
  component: Login,
});

function Login() {
  const failed = Route.useSearch({ select: ({ sso }) => sso === "failed" });
  const [company, setCompany] = useState(failed);
  useEffect(() => {
    if (failed) track("login_failed", { method: "sso", reason: "sso_returned" });
  }, [failed]);
  return company ? (
    <WithCompany failed={failed} onBack={() => setCompany(false)} />
  ) : (
    <WithEmail onCompany={() => setCompany(true)} />
  );
}

function WithEmail({ onCompany }: { onCompany: () => void }) {
  const [email, setEmail] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, run] = useBusy();

  const start = (data: { email?: string; passkey?: boolean }) =>
    run(async () => {
      setProblem("");
      try {
        const url = await beginLogin({ data });
        track("login_started", { method: "envsync" });
        await leave(url);
      } catch (error) {
        track("login_failed", { method: "envsync", reason: "start_failed" });
        setProblem(messageOf(error));
      }
    });
  const submit = () => {
    if (isEmail(email)) return void start({ email: email.trim() });
    setProblem("That doesn't look like an email address.");
  };

  return (
    <Gate title="Sign in to EnvSync" onSubmit={submit}>
      <TextField
        label="Email"
        type="email"
        inputMode="email"
        autoComplete="username"
        name="email"
        value={email}
        onChange={(text) => {
          setProblem("");
          setEmail(text);
        }}
        error={problem}
      />
      <Button type="submit" look="main" busy={busy && "One moment…"}>
        Continue
      </Button>
      <div className="gate-or">
        <span>or</span>
      </div>
      <Button disabled={busy} onClick={() => start({ passkey: true })}>
        Use a passkey
      </Button>
      {__ENTERPRISE__ && (
        <Button disabled={busy} onClick={onCompany}>
          Use single sign-on
        </Button>
      )}
    </Gate>
  );
}

function WithCompany({ failed, onBack }: { failed: boolean; onBack: () => void }) {
  const [slug, setSlug] = useState("");
  const [problem, setProblem] = useState(
    failed ? "Your company's sign-in page didn't let you in. Try again." : "",
  );
  const [busy, run] = useBusy();
  useEffect(() => {
    try {
      setSlug(localStorage.getItem(SLUG) ?? "");
    } catch {
      // Site data can be turned off, and then there is nothing to fill in.
    }
  }, []);

  const submit = () =>
    run(async () => {
      const name = slug.trim().toLowerCase();
      if (!name) return setProblem("Type your organization's slug.");
      setProblem("");
      try {
        const url = await beginCompanyLogin({ data: name });
        if (!url) {
          track("login_failed", { method: "sso", reason: "sso_start_failed" });
          return setProblem(`No organization called ${name} uses single sign-on.`);
        }
        try {
          localStorage.setItem(SLUG, name);
        } catch {
          // Only a convenience for next time.
        }
        track("login_started", { method: "sso" });
        await leave(url);
      } catch (error) {
        track("login_failed", { method: "sso", reason: "sso_start_failed" });
        setProblem(messageOf(error));
      }
    });

  return (
    <Gate
      title="Sign in with your company account"
      note="Your company's own sign-in page opens next."
      onSubmit={submit}
      foot={
        <button type="button" onClick={onBack}>
          Sign in with a password
        </button>
      }
    >
      <TextField
        label="Organization slug"
        mono
        autoFocus
        name="organization"
        value={slug}
        placeholder="your-company"
        hint="The short name in your organization's settings."
        onChange={(text) => {
          setProblem("");
          setSlug(text);
        }}
        error={problem}
      />
      <Button type="submit" look="main" busy={busy && "One moment…"}>
        Continue with SSO
      </Button>
    </Gate>
  );
}
