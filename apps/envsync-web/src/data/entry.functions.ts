import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

import { AppError } from "@/lib/app-error";
import { startCompanyLogin } from "@/server/company.server";
import { finishConnector } from "@/server/connector.server";
import { publicFailure, publicFetch } from "@/server/public-api.server";
import { currentSession, openOnboardedSession, sessionId, startLogin } from "@/server/session.server";
import { firstVisit } from "@/server/setup.server";

/** Sends people who have no reason to sign in to where they belong. */
export const loadLogin = createServerFn().handler(async () => {
  const id = sessionId();
  // An API that isn't answering shouldn't hide the sign-in page as well.
  const [session, first] = await Promise.all([
    id ? currentSession(id).catch(() => null) : null,
    firstVisit().catch(() => null),
  ]);
  if (first) throw redirect({ to: "/setup", replace: true });
  if (session) throw redirect({ to: "/projects", replace: true });
});

export const beginLogin = createServerFn({ method: "POST" })
  .validator((data: { email?: string; passkey?: boolean }) => data)
  .handler(({ data }) => startLogin(data));

export const beginCompanyLogin = createServerFn({ method: "POST" })
  .validator((slug: string) => slug)
  .handler(({ data }) => startCompanyLogin(data));

export const loadSetup = createServerFn().handler(async () => {
  const first = await firstVisit();
  if (!first) throw redirect({ to: "/login", replace: true });
  return first;
});

type Setup = { organization: string; name: string; email: string; password: string; token: string };

export const setUp = createServerFn({ method: "POST" })
  .validator((data: Setup) => data)
  .handler(async ({ data }) => {
    const response = await publicFetch("/api/setup/first-visit", {
      headers: data.token ? { "X-EnvSync-Setup-Token": data.token } : undefined,
      body: {
        org_name: data.organization,
        admin_full_name: data.name,
        admin_email: data.email,
        admin_password: data.password,
      },
    });
    if (!response.ok) throw await publicFailure(response);
  });

export type Invitation = { email: string; hasAccount: boolean; used: boolean };

const invitePath = (code: string) => `/api/onboarding/user/${encodeURIComponent(code)}`;

/** Null when no invitation has this code. */
export const loadInvitation = createServerFn()
  .validator((code: string) => code)
  .handler(async ({ data }): Promise<Invitation | null> => {
    const response = await publicFetch(invitePath(data));
    if (response.status > 500) throw await publicFailure(response);
    const body = (await response.json().catch(() => null)) as {
      invite?: { email: string; account_exists?: boolean; is_accepted: boolean };
    } | null;
    if (!response.ok || !body?.invite) return null;
    const { email, account_exists, is_accepted } = body.invite;
    return { email, hasAccount: !!account_exists, used: is_accepted };
  });

/** Their own certificate, when the organization uses them. The API sends no private key here. */
export type JoinedWith = { rootCa: string; certificate: string } | null;

export const acceptInvitation = createServerFn({ method: "POST" })
  .validator((data: { code: string; name?: string; password?: string }) => data)
  .handler(async ({ data: { code, name, password } }): Promise<JoinedWith> => {
    const response = await publicFetch(`${invitePath(code)}/accept`, {
      method: "PUT",
      body: { full_name: name, password },
    });
    if (!response.ok) throw await publicFailure(response);
    const { generated_certificate_bundle: bundle } = (await response.json()) as {
      generated_certificate_bundle?: { root_ca_pem: string; member_cert_pem: string } | null;
    };
    return bundle ? { rootCa: bundle.root_ca_pem, certificate: bundle.member_cert_pem } : null;
  });

export type Finished = { problem: string } | null;

/** Signs in someone who just made their account from an agent or the command line. */
export const finishOnboarding = createServerFn({ method: "POST" })
  .validator((data: { sid: string; nonce: string }) => data)
  .handler(async ({ data: { sid, nonce } }): Promise<Finished> => {
    if (!sid && !nonce) {
      const id = sessionId();
      if (id && (await currentSession(id))) return null;
      throw redirect({ to: "/login", replace: true });
    }
    try {
      await openOnboardedSession(sid, nonce);
    } catch (error) {
      if (error instanceof AppError) return { problem: error.message };
      throw error;
    }
    // Drops the one-time code from the address bar and the browser's history.
    throw redirect({ to: "/onboard/complete", replace: true });
  });

export const finishConnectorLogin = createServerFn({ method: "POST" })
  .validator((data: { code: string; state: string }) => data)
  .handler(async ({ data: { code, state } }): Promise<{ problem: string }> => {
    if (!code || !state) return { problem: "It was stopped before the end. You can try again." };
    let group: string;
    try {
      ({ group } = await finishConnector(code, state));
    } catch (error) {
      if (error instanceof AppError && error.code !== "AUTH_RELOGIN_REQUIRED") {
        return { problem: error.message };
      }
      throw error;
    }
    throw redirect({ href: `/agents?group=${encodeURIComponent(group)}`, replace: true });
  });
