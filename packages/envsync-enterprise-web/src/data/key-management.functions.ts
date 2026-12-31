import type {
  CommitOrgKmsConfigRequest,
  KmsHistoryEntry,
  ListKmsEditsResponse,
  OrgKmsConfigResponse,
} from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import { AppError } from "@shell/lib/app-error";
import { loadPeople } from "@shell/data/projects.functions";
import { api, apiJson } from "@shell/server/api.server";

import { describeEdit, sourceBefore, stageOf } from "../components/keys/key-setup";

/** The client asks for these with a query the API doesn't read. */
const editsOf = async (resource: "config" | "key", id: string) =>
  (await apiJson<ListKmsEditsResponse>(`/api/v1/manage/kms/edits?${new URLSearchParams({ resource, id })}`)).edits;

/** Steps that move the projects' keys. Only the activity log keeps these. */
const STEPS: Record<string, string> = {
  kms_dek_rewrap_enqueued: "Started using a key of your own",
  kms_detach_enqueued: "Handed the key back to EnvSync",
  kms_kek_rotated: "Rotated the organization key",
};

async function readSteps() {
  const { auditLogs } = await api.auditLogs.getAuditLogs("1", "50", undefined, undefined, undefined, "kms_");
  return auditLogs.filter((line) => STEPS[line.action]);
}
type Step = Awaited<ReturnType<typeof readSteps>>[number];

/** The newest move of every project to another key, whether it still runs or not. */
async function readJob(steps: Step[]) {
  const line = steps.find((step) => step.action !== "kms_kek_rotated");
  const { job_id } = line ? (JSON.parse(line.details) as { job_id?: string }) : {};
  if (!job_id) return null;
  const { status, error_message } = await api.enterpriseCmk.getOrgKmsJob(job_id);
  return { running: status === "pending" || status === "running", problem: error_message };
}

type Return = { edit: string; revision: number; to: string; signIn: boolean };
export type KeyLine = { id: string; at: string; by: string | null; text: string; back: Return | null };

const configLine = (edit: KmsHistoryEntry, config: OrgKmsConfigResponse, canReturn: boolean): KeyLine => ({
  id: edit.id,
  at: edit.time,
  by: edit.actor,
  text: describeEdit(edit.field_changes),
  back: canReturn
    ? {
        edit: edit.id,
        revision: config.revision,
        to: sourceBefore(edit.field_changes, config.source),
        signIn: false,
      }
    : null,
});

const signInLine = (edit: KmsHistoryEntry, revision: number, canReturn: boolean): KeyLine => ({
  id: edit.id,
  at: edit.time,
  by: edit.actor,
  text: edit.field_changes.some((change) => change.rollback)
    ? "Went back to the sign-in before"
    : "Changed EnvSync's sign-in",
  back: canReturn && edit.restores_value ? { edit: edit.id, revision, to: "", signIn: true } : null,
});

export const loadKeys = createServerFn()
  .validator((orgId: string) => orgId)
  .handler(async ({ data: orgId }) => {
    const [config, configEdits, steps, { apps }, people] = await Promise.all([
      api.enterpriseCmk.getOrgKmsConfig(),
      editsOf("config", orgId),
      readSteps(),
      api.enterpriseCmk.listOrgKmsApps(),
      loadPeople(),
    ]);
    const credential = config.credentials?.find((one) => one.id === config.credential_secret_id);
    const [signInEdits, job] = await Promise.all([
      credential ? editsOf("key", credential.id) : [],
      readJob(steps),
    ]);
    const { source, status, last_verified_at: checkedAt } = config;
    const lastEdit = [configEdits[0]?.time, signInEdits[0]?.time].filter((at) => !!at).sort();
    const stage = stageOf({ source, status, checkedAt }, lastEdit.at(-1) ?? null);
    // The API takes back the newest edit only, and only while no project is locked with that key.
    const settled = source !== "managed" && stage !== "pointed";
    const inUse = steps.find((step) => step.action !== "kms_kek_rotated" && stage === "in-use");
    const lines = [
      ...configEdits.map((edit, index) => configLine(edit, config, index === 0 && !settled && !job?.running)),
      ...signInEdits.map((edit, index) => signInLine(edit, credential!.revision, index === 0 && !job?.running)),
      ...steps.map((step) => ({
        id: step.id,
        at: step.created_at,
        by: step.user_id,
        text: STEPS[step.action]!,
        back: null,
      })),
    ];
    return {
      source: source as string,
      stage,
      ref: config.key_ref,
      region: config.region,
      version: config.kek_version,
      checkedAt,
      since: inUse?.created_at ?? null,
      problem: config.last_error,
      job,
      projects: apps.map((app) => ({ id: app.app_id, name: app.name, version: app.version })),
      history: lines
        .sort((a, b) => b.at.localeCompare(a.at))
        .map(({ by, ...line }) => ({ ...line, by: people.find((person) => person.id === by) ?? null })),
    };
  });
export type Keys = Awaited<ReturnType<typeof loadKeys>>;

type NewKey = { source: string; ref: string; region: string | null; signIn: string };

/** One stored sign-in for each cloud, used again next time, because the API can't delete one. */
async function storeSignIn(config: OrgKmsConfigResponse, source: string, value: string) {
  const known = config.credentials?.find((one) => one.key === source);
  if (!known) return (await api.enterpriseCmk.createOrgKmsCredential({ key: source, value })).id;
  const { revision, description } = known;
  await api.enterpriseCmk.commitOrgKmsCredential(known.id, { name: source, description, value, revision });
  return known.id;
}

export const pointAtKey = createServerFn({ method: "POST" })
  .validator((key: NewKey) => key)
  .handler(async ({ data: { source, ref, region, signIn } }) => {
    const config = await api.enterpriseCmk.getOrgKmsConfig();
    await api.enterpriseCmk.commitOrgKmsConfig({
      source: source as CommitOrgKmsConfigRequest.source,
      key_ref: ref,
      region,
      credential_secret_id: await storeSignIn(config, source, signIn),
      revision: config.revision,
    });
  });

export const editKey = createServerFn({ method: "POST" })
  .validator((change: { region: string | null; signIn: string }) => change)
  .handler(async ({ data: { region, signIn } }) => {
    const config = await api.enterpriseCmk.getOrgKmsConfig();
    const { source, key_ref, credential_secret_id, revision } = config;
    if (signIn) {
      const current = config.credentials?.find((one) => one.id === credential_secret_id);
      if (!current) throw new AppError("The sign-in for this key is gone. Hand the key back first.", 409);
      await api.enterpriseCmk.commitOrgKmsCredential(current.id, {
        name: current.key,
        description: current.description,
        value: signIn,
        revision: current.revision,
      });
    }
    if (region !== config.region) {
      await api.enterpriseCmk.commitOrgKmsConfig({
        source: source as string as CommitOrgKmsConfigRequest.source,
        key_ref,
        region,
        credential_secret_id,
        revision,
      });
    }
  });

/** Forgets a key that isn't in use yet. */
export const stopKeySetup = createServerFn({ method: "POST" }).handler(async () => {
  const { revision } = await api.enterpriseCmk.getOrgKmsConfig();
  await api.enterpriseCmk.commitOrgKmsConfig({
    source: "managed" as CommitOrgKmsConfigRequest.source,
    revision,
  });
});

export const goBack = createServerFn({ method: "POST" })
  .validator((back: { edit: string; revision: number }) => back)
  .handler(async ({ data: { edit, revision } }) => {
    await api.enterpriseCmk.rollbackOrgKmsEdit(edit, { revision });
  });

const actions = {
  check: () => api.enterpriseCmk.verifyOrgKms(),
  use: () => api.enterpriseCmk.attachOrgKms(),
  rotate: () => api.enterpriseCmk.rotateOrgKmsKek(),
  handBack: () => api.enterpriseCmk.detachOrgKms(),
};

export const runKeyAction = createServerFn({ method: "POST" })
  .validator((action: keyof typeof actions) => action)
  .handler(async ({ data }) => {
    await actions[data]();
  });
