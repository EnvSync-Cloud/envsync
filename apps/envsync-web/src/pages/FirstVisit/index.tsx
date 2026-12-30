import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { firstVisitGate } from "@/lib/first-visit-gate";
import { runtimeConfig } from "@/utils/runtime-config";

const SETUP_TOKEN_HEADER = "X-EnvSync-Setup-Token";
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_HINT =
  "Use at least 8 characters with uppercase, lowercase, number and special character.";

export type SetupFormDraft = {
  org_name: string;
  org_slug: string;
  admin_full_name: string;
  admin_email: string;
  admin_password: string;
};

export function validateSetupForm(
  draft: SetupFormDraft,
): Partial<Record<keyof SetupFormDraft, string>> {
  const errors: Partial<Record<keyof SetupFormDraft, string>> = {};
  if (!draft.org_name.trim()) {
    errors.org_name = "Organization name is required.";
  }
  if (draft.org_slug.trim() && !SLUG_PATTERN.test(draft.org_slug.trim())) {
    errors.org_slug = "Use lowercase letters, numbers and dashes only.";
  }
  if (!draft.admin_email.trim()) {
    errors.admin_email = "Email is required.";
  } else if (!EMAIL_PATTERN.test(draft.admin_email.trim())) {
    errors.admin_email = "Enter a valid email address.";
  }
  if (!draft.admin_password) {
    errors.admin_password = "Password is required.";
  } else if (
    draft.admin_password.length < 8 ||
    !/[A-Z]/.test(draft.admin_password) ||
    !/[a-z]/.test(draft.admin_password) ||
    !/[0-9]/.test(draft.admin_password) ||
    !/[!@#$%^&*(),.?":{}|<>]/.test(draft.admin_password)
  ) {
    errors.admin_password = PASSWORD_HINT;
  }
  return errors;
}

type FirstVisitStatus = {
  first_visit: boolean;
  deployment_mode: string;
  edition: string;
  setup_token_required: boolean;
};

function apiBase() {
  return runtimeConfig.apiBaseUrl.replace(/\/$/, "");
}

export default function FirstVisitPage() {
  const navigate = useNavigate();
  const [token, setToken] = useState("");
  const [needsToken, setNeedsToken] = useState(false);
  const [tokenError, setTokenError] = useState("");
  const [ready, setReady] = useState(false);
  const [draft, setDraft] = useState<SetupFormDraft>({
    org_name: "",
    org_slug: "",
    admin_full_name: "",
    admin_email: "",
    admin_password: "",
  });
  const [touched, setTouched] = useState<Partial<Record<keyof SetupFormDraft, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [formError, setFormError] = useState("");
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [alreadySetup, setAlreadySetup] = useState(false);

  const fieldErrors = validateSetupForm(draft);

  async function readStatus(setupToken: string) {
    const response = await fetch(`${apiBase()}/api/setup/first-visit`, {
      headers: setupToken ? { [SETUP_TOKEN_HEADER]: setupToken } : undefined,
    });
    const body = (await response.json().catch(() => null)) as
      | (FirstVisitStatus & { code?: string })
      | null;
    return {
      status: response.status,
      gate: firstVisitGate({
        status: response.status,
        code: body?.code ?? null,
        firstVisit: body?.first_visit,
      }),
    };
  }

  function applyStatus(result: Awaited<ReturnType<typeof readStatus>>) {
    if (result.gate === "complete") {
      setAlreadySetup(true);
      return "complete" as const;
    }
    if (result.gate === "login") {
      navigate("/login", { replace: true });
      return "login" as const;
    }
    if (result.status === 401) {
      setNeedsToken(true);
      return "token" as const;
    }
    if (result.gate === "setup") {
      setNeedsToken(false);
      setReady(true);
      return "ready" as const;
    }
    return "stay" as const;
  }

  useEffect(() => {
    if (runtimeConfig.deploymentMode !== "selfhosted") {
      navigate("/login", { replace: true });
      return;
    }
    let cancelled = false;
    readStatus("")
      .then((result) => {
        if (!cancelled) applyStatus(result);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function unlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTokenError("");
    try {
      const result = applyStatus(await readStatus(token));
      if (result === "token") {
        setTokenError("That setup token was not accepted.");
      }
    } catch {
      setTokenError("That setup token was not accepted.");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    setFormError("");
    if (Object.keys(fieldErrors).length > 0) return;
    setPending(true);
    try {
      const response = await fetch(`${apiBase()}/api/setup/first-visit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { [SETUP_TOKEN_HEADER]: token } : {}),
        },
        body: JSON.stringify({
          org_name: draft.org_name.trim(),
          org_slug: draft.org_slug.trim() || undefined,
          admin_email: draft.admin_email.trim(),
          admin_full_name: draft.admin_full_name.trim() || undefined,
          admin_password: draft.admin_password,
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        error?: string;
        code?: string;
      } | null;
      const gate = firstVisitGate({ status: response.status, code: body?.code ?? null });
      if (gate === "complete") {
        setAlreadySetup(true);
        return;
      }
      if (gate === "login") {
        navigate("/login", { replace: true });
        return;
      }
      if (!response.ok) {
        setFormError(body?.error || "This install could not be set up.");
        return;
      }
      setDone(true);
    } catch {
      setFormError("This install could not be set up.");
    } finally {
      setPending(false);
    }
  }

  function showFieldError(field: keyof SetupFormDraft) {
    return (touched[field] || submitted) && fieldErrors[field] ? fieldErrors[field] : null;
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md" data-testid="first-visit-card">
        <CardHeader>
          <CardTitle>Set up EnvSync</CardTitle>
          <CardDescription>
            Create the first organization for this install. Later organizations stay on the deploy
            CLI.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {alreadySetup ? (
            <div className="space-y-4" data-testid="first-visit-already-setup">
              <p className="text-sm text-muted-foreground">
                This install is already set up. You are not signed in. Sign in with an admin account
                to continue.
              </p>
              <Button
                type="button"
                className="w-full"
                onClick={() => navigate("/login")}
                data-testid="first-visit-sign-in"
              >
                Sign in
              </Button>
            </div>
          ) : done ? (
            <div className="space-y-4" data-testid="first-visit-done">
              <p className="text-sm text-muted-foreground">
                The organization is ready. You are not signed in yet. Sign in with the admin email
                you entered.
              </p>
              <Button
                type="button"
                className="w-full"
                onClick={() => navigate("/login")}
                data-testid="first-visit-continue"
              >
                Continue to sign in
              </Button>
            </div>
          ) : needsToken && !ready ? (
            <form className="space-y-4" onSubmit={(event) => void unlock(event)}>
              <div className="space-y-2">
                <Label htmlFor="setup_token">Step 1 · Setup token</Label>
                <Input
                  id="setup_token"
                  name="setup_token"
                  type="password"
                  autoComplete="off"
                  required
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                  data-testid="first-visit-token"
                />
                <p className="text-sm text-muted-foreground">
                  This install protects setup with ENVSYNC_SETUP_TOKEN. Enter the token shown once
                  when it was generated.
                </p>
              </div>
              {tokenError ? (
                <p className="text-sm text-destructive-text" data-testid="first-visit-error">
                  {tokenError}
                </p>
              ) : null}
              <Button type="submit" className="w-full" data-testid="first-visit-submit">
                Continue
              </Button>
            </form>
          ) : (
            <form className="space-y-6" onSubmit={(event) => void submit(event)}>
              <div className="space-y-4">
                <p className="text-sm font-medium text-muted-foreground">
                  Step 1 · Organization
                </p>
                <div className="space-y-2">
                  <Label htmlFor="org_name">Organization</Label>
                  <Input
                    id="org_name"
                    name="org_name"
                    required
                    value={draft.org_name}
                    onChange={(event) => setDraft({ ...draft, org_name: event.target.value })}
                    onBlur={() => setTouched({ ...touched, org_name: true })}
                    data-testid="first-visit-org-name"
                  />
                  {showFieldError("org_name") ? (
                    <p className="text-sm text-destructive-text">{showFieldError("org_name")}</p>
                  ) : null}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="org_slug">Organization URL (optional)</Label>
                  <Input
                    id="org_slug"
                    name="org_slug"
                    value={draft.org_slug}
                    onChange={(event) => setDraft({ ...draft, org_slug: event.target.value })}
                    onBlur={() => setTouched({ ...touched, org_slug: true })}
                    data-testid="first-visit-slug"
                  />
                  {showFieldError("org_slug") ? (
                    <p className="text-sm text-destructive-text">{showFieldError("org_slug")}</p>
                  ) : null}
                </div>
              </div>
              <div className="space-y-4">
                <p className="text-sm font-medium text-muted-foreground">
                  Step 2 · Admin account
                </p>
                <div className="space-y-2">
                  <Label htmlFor="admin_full_name">Your name</Label>
                  <Input
                    id="admin_full_name"
                    name="admin_full_name"
                    value={draft.admin_full_name}
                    onChange={(event) =>
                      setDraft({ ...draft, admin_full_name: event.target.value })
                    }
                    data-testid="first-visit-name"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="admin_email">Email</Label>
                  <Input
                    id="admin_email"
                    name="admin_email"
                    type="email"
                    required
                    autoComplete="email"
                    value={draft.admin_email}
                    onChange={(event) => setDraft({ ...draft, admin_email: event.target.value })}
                    onBlur={() => setTouched({ ...touched, admin_email: true })}
                    data-testid="first-visit-email"
                  />
                  {showFieldError("admin_email") ? (
                    <p className="text-sm text-destructive-text">{showFieldError("admin_email")}</p>
                  ) : null}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="admin_password">Password</Label>
                  <Input
                    id="admin_password"
                    name="admin_password"
                    type="password"
                    required
                    autoComplete="new-password"
                    value={draft.admin_password}
                    onChange={(event) =>
                      setDraft({ ...draft, admin_password: event.target.value })
                    }
                    onBlur={() => setTouched({ ...touched, admin_password: true })}
                    data-testid="first-visit-password"
                  />
                  <p className="text-sm text-muted-foreground">{PASSWORD_HINT}</p>
                  {showFieldError("admin_password") ? (
                    <p className="text-sm text-destructive-text">
                      {showFieldError("admin_password")}
                    </p>
                  ) : null}
                </div>
              </div>
              {formError ? (
                <p className="text-sm text-destructive-text" data-testid="first-visit-error">
                  {formError}
                </p>
              ) : null}
              <Button
                type="submit"
                className="w-full"
                disabled={pending}
                data-testid="first-visit-submit"
              >
                {pending ? "Creating…" : "Create organization"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
