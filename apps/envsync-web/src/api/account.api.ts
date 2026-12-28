import { apiRequest } from "./base";

export type SignInMethod = {
  id: string;
  name: string;
  linked: boolean;
};

export type Passkey = {
  id: string;
  name: string;
  created_at: string;
  last_used_at?: string | null;
};

export type PasskeyBegin = {
  challenge_id: string;
  publicKey: Record<string, unknown>;
  mediation?: string;
};

export type AccountSecurity = {
  first_name: string;
  last_name: string;
  email: string;
  has_password: boolean;
  mfa_enabled: boolean;
  passkeys: Passkey[];
  sign_in_methods: SignInMethod[];
};

export type MfaEnrollment = {
  otpauth_url: string;
  qr_image: string;
  secret: string;
};

export const accountApi = {
  security: () => apiRequest<AccountSecurity>("/api/user/me/security"),
  setPassword: (password: string) =>
    apiRequest<{ message: string }>("/api/user/me/password", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  setupMfa: () =>
    apiRequest<MfaEnrollment>("/api/user/me/mfa/setup", { method: "POST" }),
  confirmMfa: (code: string) =>
    apiRequest<{ message: string }>("/api/user/me/mfa/confirm", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  disableMfa: (password: string) =>
    apiRequest<{ message: string }>("/api/user/me/mfa/disable", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  listPasskeys: () => apiRequest<Passkey[]>("/api/user/me/passkeys"),
  beginPasskey: () =>
    apiRequest<PasskeyBegin>("/api/user/me/passkeys/register/begin", { method: "POST" }),
  finishPasskey: (payload: {
    challenge_id: string;
    credential: Record<string, unknown>;
    name?: string;
  }) =>
    apiRequest<Passkey>("/api/user/me/passkeys/register/finish", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  renamePasskey: (id: string, name: string) =>
    apiRequest<{ message: string }>(`/api/user/me/passkeys/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    }),
  deletePasskey: (id: string) =>
    apiRequest<{ message: string }>(`/api/user/me/passkeys/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
};
