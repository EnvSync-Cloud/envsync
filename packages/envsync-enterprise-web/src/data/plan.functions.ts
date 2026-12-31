import { createServerFn } from "@tanstack/react-start";

import { api } from "@shell/server/api.server";
import { publicConfig } from "@shell/server/env.server";

/** What an install on someone's own servers has instead of a hosted plan. Null on the hosted one. */
export const loadInstall = createServerFn().handler(async () => {
  if (publicConfig().hosted) return null;
  const [me, { required, reason, state }] = await Promise.all([
    api.authentication.whoami(),
    api.license.getManagementLicenseStatus(),
  ]);
  return {
    // The license decides this one, and not the plan.
    maxOrganizations: (me as { max_orgs?: number | null }).max_orgs ?? null,
    license: {
      required,
      status: state.status as string,
      until: state.lease_expires_at ?? state.certificate_expires_at ?? null,
      problem: state.last_error_message ?? reason ?? null,
    },
  };
});
export type License = NonNullable<Awaited<ReturnType<typeof loadInstall>>>["license"];

export const activateLicense = createServerFn({ method: "POST" }).handler(async () => {
  await api.license.activateManagementLicense();
});

export const checkLicense = createServerFn({ method: "POST" }).handler(async () => {
  await api.license.verifyManagementLicense();
});
