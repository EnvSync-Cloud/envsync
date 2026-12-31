import type { ApiKeyResponse, BaseCertificateResponse } from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import { AppError } from "@/lib/app-error";
import { leavesNoAdmin } from "@/lib/roles";
import { api, apiJson } from "@/server/api.server";
import { readDevices } from "@/server/devices.server";
import { everyPage, readStaff } from "@/server/people.server";
import { storePicture } from "@/server/pictures.server";

export type { Device } from "@/server/devices.server";

export const loadDevices = createServerFn().handler(() => readDevices());

export const approveDevice = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    await api.authentication.approveSessionDevice(data);
  });

export const signOutDevice = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    await api.authentication.revokeSessionDevice(data);
  });

/** Certificates issued to this person, the ones EnvSync made for them included. */
async function ownCertificates(email: string) {
  const list = await everyPage<BaseCertificateResponse>(
    "/api/certificate",
    "&include_system_generated=true",
  );
  return list
    .filter((one) => one.cert_type === "member" && one.subject_email === email)
    .map((one) => ({
      id: one.id,
      subject: one.subject_cn,
      serial: one.serial_hex,
      active: one.status === "active",
    }));
}

type AccountFor = { id: string; email: string; view: boolean; keys: boolean };

export const loadAccount = createServerFn({ method: "POST" })
  .validator((data: AccountFor) => data)
  .handler(async ({ data: { id, email, view, keys } }) => {
    const [{ approval, devices }, staff, certificates, apiKeys] = await Promise.all([
      readDevices(),
      view ? readStaff() : null,
      // Some plans have no certificates, and the rest of the page works without them.
      view ? ownCertificates(email).catch(() => []) : [],
      keys ? everyPage<ApiKeyResponse>("/api/api_key") : null,
    ]);
    return {
      approval,
      devices,
      certificates,
      apiKeys: apiKeys && apiKeys.filter((key) => key.user_id === id).length,
      isLastAdmin:
        staff !== null && leavesNoAdmin({ ...staff, users: staff.users.filter((user) => user.id !== id) }),
    };
  });

type AccountSecurity = {
  has_password: boolean;
  mfa_enabled: boolean;
  passkeys: { id: string; name: string; created_at: string; last_used_at?: string | null }[];
};

/** Asks the sign-in service, which can be slow or away. Null when it doesn't answer. */
export const loadSignIn = createServerFn().handler(async () => {
  const security = await apiJson<AccountSecurity>("/api/user/me/security").catch((error) => {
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
});
export type SignIn = NonNullable<Awaited<ReturnType<typeof loadSignIn>>>;
export type Passkey = SignIn["passkeys"][number];

const ownId = async () => (await api.authentication.whoami()).user.id;

export const saveName = createServerFn({ method: "POST" })
  .validator((name: string) => name)
  .handler(async ({ data }) => {
    await api.users.updateUser(await ownId(), { full_name: data });
  });

export const setPicture = createServerFn({ method: "POST" })
  .validator((form: FormData) => form)
  .handler(async ({ data }) => {
    const [id, picture] = await Promise.all([ownId(), storePicture(data)]);
    await api.users.updateUser(id, { profile_picture_url: picture });
  });

export const sendResetLink = createServerFn({ method: "POST" }).handler(async () => {
  await api.users.updatePassword(await ownId());
});

export const setPassword = createServerFn({ method: "POST" })
  .validator((password: string) => password)
  .handler(async ({ data }) => {
    await api.users.setOwnPassword({ password: data });
  });

export const beginAuthenticator = createServerFn({ method: "POST" }).handler(async () => {
  const { qr_image, secret } = await api.users.setupMfa();
  return { picture: qr_image, secret };
});

export const confirmAuthenticator = createServerFn({ method: "POST" })
  .validator((code: string) => code)
  .handler(async ({ data }) => {
    await api.users.confirmMfa({ code: data });
  });

export const turnOffAuthenticator = createServerFn({ method: "POST" })
  .validator((password: string) => password)
  .handler(async ({ data }) => {
    await api.users.disableMfa({ password: data });
  });

const PASSKEYS = "/api/user/me/passkeys";

const send = <T = void>(path: string, method: string, body?: object) =>
  apiJson<T>(path, {
    method,
    ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });

/** As text, because the browser's credentials have no fixed shape a server function could check. */
export const beginPasskey = createServerFn({ method: "POST" }).handler(async () => {
  const { challenge_id, publicKey } = await send<{ challenge_id: string; publicKey: object }>(
    `${PASSKEYS}/register/begin`,
    "POST",
  );
  return { challenge: challenge_id, options: JSON.stringify(publicKey) };
});

export const finishPasskey = createServerFn({ method: "POST" })
  .validator((data: { challenge: string; credential: string; name: string }) => data)
  .handler(async ({ data: { challenge, credential, name } }) => {
    await send(`${PASSKEYS}/register/finish`, "POST", {
      challenge_id: challenge,
      credential: JSON.parse(credential) as object,
      name,
    });
  });

export const renamePasskey = createServerFn({ method: "POST" })
  .validator((data: { id: string; name: string }) => data)
  .handler(async ({ data: { id, name } }) => {
    await send(`${PASSKEYS}/${encodeURIComponent(id)}`, "PATCH", { name });
  });

export const deletePasskey = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    await send(`${PASSKEYS}/${encodeURIComponent(data)}`, "DELETE");
  });

/** Ends this membership, and the whole account when it was the only one. */
export const leaveOrganization = createServerFn({ method: "POST" }).handler(async () => {
  const id = await ownId();
  try {
    await api.users.deleteUser(id);
  } catch (error) {
    // The API writes its audit entry for a person it has just deleted, so it fails after the work is done.
    const isGone = `(${id}) is not present in table "users"`;
    if (!(error instanceof AppError && error.message.includes(isGone))) throw error;
  }
});
