import { type FormEvent, useEffect, useState } from "react";

import { button } from "@/components/ui/button";
import { CardPage } from "@/components/onboarding/card";
import { Field, FormError, Submit } from "@/components/ui/fields";
import {
  exchangeMcpOAuthSocial,
  loadMcpOAuthContext,
  mcpOAuthError,
  mcpOAuthSocialURL,
  readMcpOAuthFlow,
  rememberMcpOAuthFlow,
  resolveMcpOAuthFlow,
  safeOAuthRedirect,
  submitMcpOAuthConsent,
  submitMcpOAuthLogin,
  submitMcpOAuthMfa,
  submitMcpOAuthOrganization,
  type McpOAuthContext,
  type McpOAuthScope,
} from "@/lib/mcp-oauth";
import { runtimeConfig } from "@/lib/runtime-config";

function flowStore() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function checkedByDefault(scope: McpOAuthScope) {
  return !scope.optional || !scope.sensitive;
}

export function McpOAuthCard({
  initialFlow,
  initialSocial,
  initialError,
}: {
  initialFlow: string;
  initialSocial: string;
  initialError: string;
}) {
  const [flow, setFlow] = useState(initialFlow);
  const [context, setContext] = useState<McpOAuthContext | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [organization, setOrganization] = useState("");
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [error, setError] = useState(initialError ? mcpOAuthError(initialError, "") : "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const store = flowStore();
    const search = window.location.search;
    const resolved = store ? resolveMcpOAuthFlow(search, store) : initialFlow;
    if (resolved) setFlow(resolved);
    const url = new URL(window.location.href);
    url.searchParams.delete("flow");
    url.searchParams.delete("oauth_social");
    url.searchParams.delete("oauth_error");
    url.searchParams.set("mode", "oauth");
    window.history.replaceState({}, "", `${url.pathname}?${url.searchParams.toString()}`);
    const social = new URLSearchParams(search).get("oauth_social")?.trim() || initialSocial;
    if (!resolved) {
      setError("This sign-in link is missing or has expired. Start again from the application.");
      return;
    }
    let cancelled = false;
    setBusy(true);
    const task = social
      ? exchangeMcpOAuthSocial({ flow: resolved, code: social })
      : loadMcpOAuthContext(resolved);
    task
      .then((payload) => {
        if (cancelled) return;
        if (payload.flow && store) {
          rememberMcpOAuthFlow(store, payload.flow);
          setFlow(payload.flow);
        }
        if (payload.redirect_to) {
          followRedirect(payload.redirect_to);
          return;
        }
        if (payload.step) {
          setContext(payload as McpOAuthContext);
          if (payload.login_hint) setUsername(payload.login_hint);
          const next: Record<string, boolean> = {};
          for (const scope of payload.scopes ?? []) next[scope.name] = checkedByDefault(scope);
          setSelected(next);
          if (payload.organizations?.length === 1) setOrganization(payload.organizations[0].id);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : mcpOAuthError("", ""));
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialFlow, initialSocial]);

  function followRedirect(target: string) {
    const safe = safeOAuthRedirect(target);
    if (!safe) {
      setError("The application redirect was rejected.");
      return;
    }
    window.location.assign(safe);
  }

  function applyResult(payload: { flow?: string; step?: McpOAuthContext["step"]; redirect_to?: string }) {
    const store = flowStore();
    if (payload.flow) {
      if (store) rememberMcpOAuthFlow(store, payload.flow);
      setFlow(payload.flow);
    }
    if (payload.redirect_to) {
      followRedirect(payload.redirect_to);
      return;
    }
    const nextFlow = payload.flow || flow;
    if (!payload.step || !nextFlow) return;
    setBusy(true);
    loadMcpOAuthContext(nextFlow)
      .then((view) => {
        setContext(view);
        const checks: Record<string, boolean> = {};
        for (const scope of view.scopes ?? []) checks[scope.name] = checkedByDefault(scope);
        setSelected(checks);
        if (view.organizations?.length === 1) setOrganization(view.organizations[0].id);
      })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : mcpOAuthError("", ""));
      })
      .finally(() => setBusy(false));
  }

  async function onLogin(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      applyResult(await submitMcpOAuthLogin({ flow, username: username.trim(), password }));
      setPassword("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Email or password is incorrect.");
      setBusy(false);
    }
  }

  async function onMfa(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      applyResult(await submitMcpOAuthMfa({ flow, code: code.trim() }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That code is not valid.");
      setBusy(false);
    }
  }

  async function onOrganization(decision: "continue" | "deny") {
    setError("");
    setBusy(true);
    try {
      applyResult(await submitMcpOAuthOrganization({ flow, organization, decision }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Choose an organization you belong to.");
      setBusy(false);
    }
  }

  async function onConsent(decision: "approve" | "deny") {
    setError("");
    setBusy(true);
    try {
      const scopes = Object.entries(selected)
        .filter(([, on]) => on)
        .map(([name]) => name);
      applyResult(
        await submitMcpOAuthConsent({
          flow,
          decision,
          scopes,
          organization: organization || undefined,
        }),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The authorization could not be completed.");
      setBusy(false);
    }
  }

  function startSocial(provider: "google" | "github") {
    const current = flow || (flowStore() ? readMcpOAuthFlow(flowStore()!) : "");
    if (!current) {
      setError("This sign-in link is missing or has expired. Start again from the application.");
      return;
    }
    window.location.assign(mcpOAuthSocialURL(runtimeConfig.authBaseUrl, provider, current));
  }

  if (!context) {
    return (
      <CardPage title="Sign in" lead="EnvSync is checking this authorization request.">
        <FormError>{error}</FormError>
        {busy && !error ? <p className="text-[15px] text-muted">One moment…</p> : null}
      </CardPage>
    );
  }

  const client = context.client_name || "This application";

  if (context.step === "login") {
    return (
      <CardPage title="Sign in" lead={`${client} wants to use your EnvSync account.`}>
        <FormError>{error}</FormError>
        {context.password ? (
          <form className="grid gap-4" onSubmit={onLogin}>
            <Field
              id="mcp-oauth-username"
              label="Email or username"
              autoComplete="username"
              value={username}
              onChange={setUsername}
            />
            <Field
              id="mcp-oauth-password"
              label="Password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={setPassword}
            />
            <Submit busy={busy} busyWords="Signing in">
              Continue
            </Submit>
          </form>
        ) : null}
        {context.providers?.includes("google") || context.providers?.includes("github") ? (
          <div className="grid gap-3">
            {context.providers.includes("github") ? (
              <button type="button" className={button("key", "lg", "w-full")} onClick={() => startSocial("github")}>
                Continue with GitHub
              </button>
            ) : null}
            {context.providers.includes("google") ? (
              <button type="button" className={button("key", "lg", "w-full")} onClick={() => startSocial("google")}>
                Continue with Google
              </button>
            ) : null}
          </div>
        ) : null}
      </CardPage>
    );
  }

  if (context.step === "mfa") {
    return (
      <CardPage title="Two-factor authentication" lead="Enter the code from your authenticator app.">
        <FormError>{error}</FormError>
        <form className="grid gap-4" onSubmit={onMfa}>
          <Field
            id="mcp-oauth-mfa"
            label="Authentication code"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={setCode}
          />
          <Submit busy={busy} busyWords="Checking">
            Continue
          </Submit>
        </form>
      </CardPage>
    );
  }

  if (context.step === "organization") {
    return (
      <CardPage title="Choose an organization" lead={`${client} will use the organization you pick.`}>
        <FormError>{error}</FormError>
        {context.empty_orgs || !context.organizations?.length ? (
          <p className="text-[15px] text-muted">You are not a member of an organization this application can use.</p>
        ) : (
          <div className="grid gap-2">
            {context.organizations.map((org) => (
              <label key={org.id} className="flex items-center gap-3 rounded-control bg-ground px-4 py-3">
                <input
                  type="radio"
                  name="organization"
                  value={org.id}
                  checked={organization === org.id}
                  onChange={() => setOrganization(org.id)}
                />
                <span>{org.name}</span>
              </label>
            ))}
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <button type="button" className={button("soft", "lg")} disabled={busy} onClick={() => onOrganization("deny")}>
            Deny
          </button>
          <button
            type="button"
            className={button("go", "lg")}
            disabled={busy || !organization}
            onClick={() => onOrganization("continue")}
          >
            Continue
          </button>
        </div>
      </CardPage>
    );
  }

  return (
    <CardPage title="Authorize access" lead={`${client} is asking for these permissions.`}>
      <FormError>{error}</FormError>
      <ul className="grid gap-2">
        {context.scopes.map((scope) => (
          <li key={scope.name}>
            <label className="flex items-start gap-3 text-[15px]">
              <input
                type="checkbox"
                className="mt-1"
                checked={scope.optional ? Boolean(selected[scope.name]) : true}
                disabled={!scope.optional || busy}
                onChange={(event) => setSelected((current) => ({ ...current, [scope.name]: event.target.checked }))}
              />
              <span>
                <span className="block">{scope.label || scope.name}</span>
                {scope.sensitive ? <span className="text-muted">Requires an extra confirmation.</span> : null}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-2 gap-3">
        <button type="button" className={button("soft", "lg")} disabled={busy} onClick={() => onConsent("deny")}>
          Deny
        </button>
        <button type="button" className={button("go", "lg")} disabled={busy} onClick={() => onConsent("approve")}>
          Approve
        </button>
      </div>
    </CardPage>
  );
}
