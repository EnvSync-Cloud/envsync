import type { ChangeRequestResponse } from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";

import type { RequestStatus } from "@/components/ui/marks";
import { AppError, rethrowDpopChallenge, unlessDpopChallenge } from "@/lib/app-error";
import { landingAuthUrl, locationFromUrl } from "@/lib/auth-entry";
import { activeFeatures } from "@/lib/features";
import { PREFERENCES_COOKIE, readPreferences } from "@/lib/preferences";
import { api, apiFetch, apiJson } from "@/server/api.server";
import { publicConfig, serverEnv } from "@/server/env.server";
import { readProjects } from "@/server/projects.server";
import { remembered } from "@/server/remembered.server";
import { closeSession, rememberOrganization, secretNamesForDocument, sessionId } from "@/server/session.server";
import { forgetWhoami, whoami } from "@/server/whoami.server";

export const loadPage = createServerFn().handler(async () => {
  // Names only, and only on a secrets document. The values stay on the server
  // until someone asks to see one.
  const secretNames = await secretNamesForDocument();
  return {
    config: publicConfig(),
    preferences: readPreferences(getCookie(PREFERENCES_COOKIE)),
    consent: getCookie("envsync_consent") ?? "",
    ...(secretNames.length > 0 ? { secretNames } : {}),
  };
});

/** A change request without its values, which stay on the server until someone opens it. */
export type RequestBrief = {
  id: string;
  projectId: string;
  title: string;
  status: RequestStatus;
  by: string;
  at: string;
};

async function briefsWith(status: RequestStatus): Promise<RequestBrief[]> {
  // The generated client has no way to pass the status.
  const list = await apiJson<ChangeRequestResponse[]>(`/api/change_request?status=${status}`);
  return list.map((request) => ({
    id: request.id,
    projectId: request.app_id,
    title: request.title,
    status: request.status,
    by: request.requested_by_user_id,
    at: request.reviewed_at ?? request.created_at,
  }));
}

/**
 * The API decrypts every value of the requests it lists, and this runs with every page. So the open
 * ones are asked for each time, and the decided ones, which only grow, once in a while. A long list
 * can be more than the API manages, and asking again on every page would slow down everyone. That is
 * why no answer is kept as well, and why a saved change doesn't start it over.
 */
async function requestBriefs(org: string) {
  const session = `${sessionId() ?? ""}/decided`;
  const decided = (status: RequestStatus) =>
    remembered(session, `${status}/${org}`, () => briefsWith(status).catch(noRequests));
  const lists = await Promise.all([
    briefsWith("pending").catch(noRequests),
    briefsWith("failed").catch(noRequests),
    decided("approved"),
    decided("rejected"),
  ]);
  return lists.flat().sort((a, b) => b.at.localeCompare(a.at));
}

/** A plan without change requests refuses to list them, and the sidebar has to work all the same. */
function noRequests(error: unknown): RequestBrief[] {
  rethrowDpopChallenge(error);
  if (!(error instanceof AppError) || error.status >= 500) console.error(error);
  return [];
}

/**
 * Makes the organization in the address the one this session is in. Answers with the slug of the
 * organization that is open now, or null when the person isn't in the one they asked for.
 */
export const openOrganization = createServerFn({ method: "POST" })
  .validator((slug: string | null) => slug)
  .handler(async ({ data: slug }) => {
    const { org, memberships } = await whoami();
    if (slug === null || slug === org.slug) {
      await rememberOrganization(org.slug);
      return org.slug;
    }
    const wanted = memberships.find((one) => one.org_slug === slug);
    if (!wanted) return null;
    await api.authentication.switchOrg({ org_id: wanted.org_id });
    forgetWhoami();
    await rememberOrganization(slug);
    return slug;
  });

/** Everything the frame around each page needs. */
export const loadShell = createServerFn().handler(async () => {
  const [me, permissions, projects, flags] = await Promise.all([
    whoami(),
    api.permissions.getMyPermissions(),
    readProjects(),
    api.featureFlags.getFeatureFlags().catch(unlessDpopChallenge(null)),
  ]);
  const edits = permissions.can_edit || permissions.is_admin || permissions.is_master;
  await rememberOrganization(me.org.slug);
  return {
    me: {
      id: me.user.id,
      name: me.user.full_name,
      email: me.user.email,
      picture: me.user.profile_picture_url,
      authType: me.auth_type as string,
    },
    org: { id: me.org.id, name: me.org.name, slug: me.org.slug, logo: me.org.logo_url },
    role: {
      id: me.role.id,
      name: me.role.name,
      apiKeys: me.role.have_api_access,
      billing: me.role.have_billing_options,
      audit: me.role.have_audit_access,
    },
    permissions: { ...permissions },
    organizations: me.memberships.map((one) => ({
      id: one.org_id,
      name: one.org_name,
      slug: one.org_slug,
      role: one.role_name,
      current: one.is_current,
    })),
    features: activeFeatures(me.features, flags),
    plan: me.plan ?? null,
    limits: (me.plan_limits ?? {}) as Record<string, number | boolean | string | null>,
    usage: (me.plan_usage ?? {}) as Record<string, number>,
    projects,
    requests: edits ? await requestBriefs(me.org.id) : [],
  };
});

export type Shell = Awaited<ReturnType<typeof loadShell>>;
export type Project = Shell["projects"][number];
export type Environment = Project["environments"][number];

export const switchOrganization = createServerFn({ method: "POST" })
  .validator((orgId: string) => orgId)
  .handler(async ({ data }) => {
    await api.authentication.switchOrg({ org_id: data });
  });

export const createOrganization = createServerFn({ method: "POST" })
  .validator((name: string) => name)
  .handler(async ({ data }) => {
    const { org } = await api.authentication.createOrganization({ name: data });
    await rememberOrganization(org.slug);
    return org.slug;
  });

export const signOut = createServerFn({ method: "POST" }).handler(async () => {
  const { appUrl } = serverEnv();
  // Hosted returns to the landing card. Self-host returns to the dashboard root,
  // which starts the operator's sign-in. The API's own logout URL wins when it has one.
  let next = publicConfig().hosted
    ? landingAuthUrl(locationFromUrl(appUrl), process.env.LANDING_PAGE_URL)
    : `${appUrl}/`;
  try {
    const response = await apiFetch("/api/access/web/logout", { method: "POST" });
    const body = (await response.json()) as { logoutUrl?: string };
    if (response.ok && body.logoutUrl) next = body.logoutUrl;
  } catch (error) {
    // The browser has to sign this and retry. Closing the session first would
    // drop the token the retry needs, and the proof would never be sent.
    rethrowDpopChallenge(error);
    // Signing out here has to work even when the API can't be reached.
    console.error(error);
  }
  await closeSession();
  return next;
});
