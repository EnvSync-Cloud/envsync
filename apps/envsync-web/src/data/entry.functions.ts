import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

import { AppError, isSignedOut, rethrowDpopChallenge } from "@/lib/app-error";
import { decideAuthEntry, inviteAcceptUrl, locationFromUrl } from "@/lib/auth-entry";
import { finishConnector } from "@/server/connector.server";
import { publicConfig, serverEnv } from "@/server/env.server";
import { publicFailure, publicFetch } from "@/server/public-api.server";
import { currentSession, openOnboardedSession, sessionId, startLogin } from "@/server/session.server";
import { firstVisit } from "@/server/setup.server";
import { whoami } from "@/server/whoami.server";

const inviteCard = (code: string) =>
  inviteAcceptUrl({
    hosted: true,
    token: code,
    dashboardUrl: serverEnv().appUrl,
    landingPageUrl: process.env.LANDING_PAGE_URL,
  });

/**
 * The dashboard has no sign-in form. Hosted visitors go to the landing auth card.
 * Self-hosted visitors go to the operator's sign-in page, or to setup on a first visit.
 */
export const loadLogin = createServerFn()
  .validator((data: { sso?: string }) => data)
  .handler(async ({ data }) => {
    const id = sessionId();
    // An API that isn't answering shouldn't hide the sign-in page as well.
    const [session, first] = await Promise.all([
      id
        ? currentSession(id).catch((error: unknown) => {
            rethrowDpopChallenge(error);
            return null;
          })
        : null,
      firstVisit().catch((error: unknown) => {
        rethrowDpopChallenge(error);
        return null;
      }),
    ]);
    let orgSlug: string | null = null;
    let hasSession = session !== null;
    if (session) {
      try {
        orgSlug = (await whoami()).org.slug || null;
      } catch (error) {
        rethrowDpopChallenge(error);
        if (!isSignedOut(error)) throw error;
        hasSession = false;
      }
    }
    const { appUrl } = serverEnv();
    const decision = decideAuthEntry({
      hosted: publicConfig().hosted,
      firstVisit: first !== null,
      hasSession,
      orgSlug,
      ssoFailed: data.sso === "failed",
      location: locationFromUrl(appUrl),
      landingPageUrl: process.env.LANDING_PAGE_URL,
    });
    if (decision.type === "recover") return { problem: decision.problem };
    if (decision.type === "oidc") throw redirect({ href: await startLogin(), replace: true });
    throw redirect({ href: decision.href, replace: true });
  });

export const beginLogin = createServerFn({ method: "POST" })
  .validator((data: { email?: string; passkey?: boolean }) => data)
  .handler(({ data }) => startLogin(data));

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

async function readInvitation(code: string): Promise<Invitation | null> {
  const response = await publicFetch(invitePath(code));
  if (response.status > 500) throw await publicFailure(response);
  const body = (await response.json().catch(() => null)) as {
    invite?: { email: string; account_exists?: boolean; is_accepted: boolean };
  } | null;
  if (!response.ok || !body?.invite) return null;
  const { email, account_exists, is_accepted } = body.invite;
  return { email, hasAccount: !!account_exists, used: is_accepted };
}

/** Hosted invitations are accepted on the landing card. Self-host keeps this page. */
export const openInvitation = createServerFn()
  .validator((code: string) => code)
  .handler(async ({ data }) => {
    if (publicConfig().hosted) throw redirect({ href: inviteCard(data), replace: true });
    return readInvitation(data);
  });

/** Old invite addresses. Hosted still lands on the card; self-host uses `/accept-invite`. */
export const redirectLegacyInvitation = createServerFn()
  .validator((code: string) => code)
  .handler(async ({ data }) => {
    if (publicConfig().hosted) throw redirect({ href: inviteCard(data), replace: true });
    throw redirect({ href: `/accept-invite/${encodeURIComponent(data)}`, replace: true });
  });

/** Null when no invitation has this code. */
export const loadInvitation = createServerFn()
  .validator((code: string) => code)
  .handler(async ({ data }): Promise<Invitation | null> => readInvitation(data));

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
      rethrowDpopChallenge(error);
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
      rethrowDpopChallenge(error);
      if (error instanceof AppError && error.code !== "AUTH_RELOGIN_REQUIRED") {
        return { problem: error.message };
      }
      throw error;
    }
    throw redirect({ href: `/agents?group=${encodeURIComponent(group)}`, replace: true });
  });
