import { createServerFn } from "@tanstack/react-start";

import { AppError } from "@shell/lib/app-error";
import { api } from "@shell/server/api.server";
import { eachOf } from "@shell/server/keys.server";

import { type Edit, undoTo } from "../components/organization-secrets/history";
import { ifAllowed } from "./allowed.server";

const readEdits = async (id: string): Promise<Edit[]> =>
  (await api.enterprise.listEnterpriseOrgSecretEdits(id)).edits;

export type OrganizationSecret = {
  id: string;
  name: string;
  note: string;
  version: number;
  addedAt: string;
  changedAt: string;
  /** Newest first. The API doesn't say who added it, only who changed it. */
  edits: Edit[];
  /** The connections that sign in with it. */
  usedBy: string[];
};

export const loadOrganizationSecrets = createServerFn().handler(async (): Promise<OrganizationSecret[]> => {
  const [secrets, connections] = await Promise.all([
    ifAllowed(api.enterprise.listEnterpriseOrgSecrets(), []),
    ifAllowed(api.enterprise.listEnterpriseProviderConnections(), []),
  ]);
  const listed = await eachOf(secrets, async (secret) => ({
    id: secret.id,
    name: secret.key,
    note: secret.description ?? "",
    version: secret.revision ?? 1,
    addedAt: secret.created_at,
    changedAt: secret.updated_at,
    edits: await readEdits(secret.id),
    usedBy: connections
      .filter(({ auth_config: config }) =>
        Object.entries(config).some(([field, value]) => field.endsWith("_secret_ref") && value === secret.key),
      )
      .map(({ name }) => name),
  }));
  return listed.sort((a, b) => a.name.localeCompare(b.name));
});

type Form = { name: string; note: string; value: string };

export const addSecret = createServerFn({ method: "POST" })
  .validator((form: Form) => form)
  .handler(async ({ data: { name, note, value } }) => {
    await api.enterprise.createEnterpriseOrgSecret({
      key: name.trim(),
      value,
      description: note.trim() || null,
      metadata: {},
    });
  });

export type Newer = { version: number; by: string | null; name: string; note: string };

const isConflict = (error: unknown) => error instanceof AppError && error.code === "KMS_EDIT_CONFLICT";

/** Answers with the newer version when someone else saved first. */
export const saveSecret = createServerFn({ method: "POST" })
  .validator((form: Form & { id: string; version: number }) => form)
  .handler(async ({ data: { id, version, name, note, value } }): Promise<{ newer?: Newer }> => {
    try {
      await api.enterprise.commitEnterpriseOrgSecret(id, {
        name: name.trim(),
        description: note.trim() || null,
        ...(value && { value }),
        revision: version,
      });
      return {};
    } catch (error) {
      if (!isConflict(error)) throw error;
      const [secrets, edits] = await Promise.all([api.enterprise.listEnterpriseOrgSecrets(), readEdits(id)]);
      const now = secrets.find((secret) => secret.id === id);
      if (!now) throw new AppError("That secret isn't there any more.", 404);
      const newer = { name: now.key, note: now.description ?? "", version: now.revision ?? 1 };
      return { newer: { ...newer, by: edits[0]?.actor ?? null } };
    }
  });

export const goBack = createServerFn({ method: "POST" })
  .validator((data: { id: string; version: number; to: number }) => data)
  .handler(async ({ data: { id, version, to } }) => {
    let revision = version;
    try {
      for (const edit of undoTo(await readEdits(id), to)) {
        ({ revision } = await api.enterprise.rollbackEnterpriseOrgSecretEdit(id, edit, { revision }));
      }
    } catch (error) {
      if (!isConflict(error)) throw error;
      throw new AppError("Someone else changed it just now. Look at its history, then try again.", 409);
    }
  });
