/**
 * Decodes the `?sso=…` query flag the SAML controller appends when the hosted
 * SSO flow fails and the browser is redirected back to `/auth`. Isolated into
 * its own module so the auth card can render the sentence before first paint
 * and tests can exercise the mapping without pulling React.
 *
 * Keep in sync with `packages/envsync-enterprise/src/controllers/saml.controller.ts`,
 * which is the only writer of this flag.
 */
export const SSO_RETURN_FAILED_COPY = "We couldn't start SSO for that organization.";

export function ssoErrorFromFlag(flag: string | null | undefined): string | null {
  if (!flag) return null;
  return flag === "failed" ? SSO_RETURN_FAILED_COPY : null;
}
