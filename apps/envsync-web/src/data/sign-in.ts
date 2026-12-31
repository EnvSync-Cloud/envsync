import { rethrowDpopChallenge } from "@/lib/app-error";

export type AccountSecurity = {
  has_password: boolean;
  mfa_enabled: boolean;
  passkeys: { id: string; name: string; created_at: string; last_used_at?: string | null }[];
};

/**
 * Password and two-factor for the account page.
 * Null when the sign-in service is slow or away. A proof challenge is not that:
 * the browser still has to sign `GET /api/user/me/security` and retry.
 */
export async function readSignIn(load: () => Promise<AccountSecurity>) {
  const security = await load().catch((error: unknown) => {
    rethrowDpopChallenge(error);
    console.error(error);
    return null;
  });
  return (
    security && {
      password: security.has_password,
      authenticator: security.mfa_enabled,
      passkeys: security.passkeys.map((passkey) => ({
        id: passkey.id,
        name: passkey.name,
        createdAt: passkey.created_at,
        lastUsed: passkey.last_used_at ?? null,
      })),
    }
  );
}
